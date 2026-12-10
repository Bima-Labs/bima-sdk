# React (`@bima-labs/vaults-sdk-react`)

```sh
npm i @bima-labs/vaults-sdk @bima-labs/vaults-sdk-react viem wagmi @tanstack/react-query
```

```tsx
const bima = createBimaVaults({ environment: "mainnet", rpc: { 56: BSC_RPC } });

<WagmiProvider config={wagmiConfig}>
  <QueryClientProvider client={queryClient}>
    <BimaVaultsProvider client={bima}>
      <App />
    </BimaVaultsProvider>
  </QueryClientProvider>
</WagmiProvider>;
```

| Hook                                                        | Returns                                                                    | Notes                                                                                                                                              |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useBimaVaults(query)`                                      | `UseQueryResult<VaultSummary[], BimaError>`                                | 30 s stale time, refetch on window focus                                                                                                           |
| `useBimaVault(id, { account })`                             | `UseQueryResult<VaultSummary, BimaError>`                                  | Disabled while `id` is undefined                                                                                                                   |
| `useBimaPlan(action, input \| undefined)`                   | `UseQueryResult<TxPlan, BimaError>`                                        | Pass `undefined` to disable; rebuilds on input change and ~15 s before `expiresAt`; never served past expiry                                       |
| `useBimaQuote(action, input \| undefined, { debounceMs? })` | `UseQueryResult<Quote, BimaError>`                                         | Expected amounts while the user types; debounced (300 ms), keeps the previous quote while loading, refreshes every 30 s; no pass/fail checks       |
| `useBimaExecute(opts?)`                                     | `{ execute(plan), status, step, error, errorInfo, hashes, result, reset }` | Uses wagmi's wallet client + `executePlan`; invalidates every vault query of the environment when it settles. `errorInfo` is `getErrorInfo(error)` |

Query keys (`bimaKeys`) start with `["bima-vaults", environment]` and include the chain, vault id
and the **lowercased** account, so caches never mix environments or accounts.

```tsx
function Deposit({ vaultId, account }: Props) {
  const [amount, setAmount] = useState("");
  const input = amount ? { vaultId, account, amount } : undefined;
  const quote = useBimaQuote("deposit", input);
  const plan = useBimaPlan("deposit", input);
  const exec = useBimaExecute();
  const problem = plan.error ? getErrorInfo(plan.error) : exec.errorInfo;
  return (
    <>
      <input value={amount} onChange={(e) => setAmount(e.target.value)} />
      {quote.data && (
        <p>
          You receive {formatAmount(quote.data.amounts.sharesOut!, quote.data.tokens.shareDecimals)}{" "}
          shares
        </p>
      )}
      {problem && !problem.silent && <p>{problem.message}</p>}{" "}
      {/* e.g. "Minimum deposit is 0.01 WETH" */}
      <button
        disabled={!plan.data || exec.status === "pending"}
        onClick={() => exec.execute(plan.data!)}
      >
        Deposit
      </button>
    </>
  );
}
```

The package ships no UI. `examples/react-wagmi-wallet` is a reference screen.
