/**
 * Runs `useBimaExecute` against real wagmi (no `vi.mock("wagmi")`), with wagmi's mock connector.
 * CI runs this file against both supported majors (wagmi 2 and wagmi 3), so it guards the
 * peer range: the hook must pick up the connected wallet client from `useWalletClient`.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { TxPlan } from "@bima-labs/vaults-sdk";
import { WagmiProvider, createConfig, custom, mock } from "wagmi";
import { connect, disconnect } from "wagmi/actions";
import { monadTestnet } from "wagmi/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { A, makeWorld } from "../../sdk/test/helpers/world.js";
import { BimaVaultsProvider, useBimaExecute } from "../src/index.js";

const execMock = vi.fn();
vi.mock("@bima-labs/vaults-sdk/viem", () => ({ executePlan: (...a: unknown[]) => execMock(...a) }));

/** Answers the few JSON-RPC calls wagmi makes, so the test never touches the network. */
function rpc(method: string): unknown {
  if (method === "eth_chainId") return `0x${monadTestnet.id.toString(16)}`;
  if (method === "eth_accounts" || method === "eth_requestAccounts") return [A.user];
  return null;
}
// wagmi's mock connector sends some calls to the chain's default RPC URL through fetch.
vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as { id: number; method: string };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rpc(body.method) }), {
    headers: { "content-type": "application/json" },
  });
});

function setup() {
  const config = createConfig({
    chains: [monadTestnet],
    connectors: [mock({ accounts: [A.user] })],
    transports: { [monadTestnet.id]: custom({ request: async ({ method }) => rpc(method) }) },
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { client } = makeWorld();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WagmiProvider config={config}>
      <QueryClientProvider client={qc}>
        <BimaVaultsProvider client={client}>{children}</BimaVaultsProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
  return { config, wrapper };
}

const plan = { chainId: monadTestnet.id } as unknown as TxPlan;

beforeEach(() => {
  execMock.mockReset();
  execMock.mockResolvedValue({ hashes: [], result: undefined });
});

describe("useBimaExecute with real wagmi", () => {
  it("throws WALLET_NOT_CONNECTED until a wallet connects, then uses wagmi's wallet client", async () => {
    const { config, wrapper } = setup();
    const { result } = renderHook(() => useBimaExecute(), { wrapper });

    await expect(result.current.execute(plan)).rejects.toMatchObject({
      code: "WALLET_NOT_CONNECTED",
    });
    expect(execMock).not.toHaveBeenCalled();

    await act(async () => {
      await connect(config, { connector: config.connectors[0]! });
    });

    await waitFor(async () => {
      await result.current.execute(plan);
      expect(execMock).toHaveBeenCalled();
    });
    const opts = execMock.mock.calls.at(-1)![0] as {
      walletClient: { account: { address: string }; chain: { id: number } };
    };
    expect(opts.walletClient.account.address.toLowerCase()).toBe(A.user.toLowerCase());
    expect(opts.walletClient.chain.id).toBe(monadTestnet.id);

    await act(async () => {
      await disconnect(config);
    });
    await waitFor(() =>
      expect(result.current.execute(plan)).rejects.toMatchObject({
        code: "WALLET_NOT_CONNECTED",
      }),
    );
  });
});
