import {
  BimaError,
  BimaErrorCode,
  type ChainId,
  type ClaimInput,
  type ClaimQuoteInput,
  type DepositInput,
  type DepositQuoteInput,
  type ErrorInfo,
  getErrorInfo,
  getInternals,
  type ListQuery,
  type Quote,
  type RedeemInput,
  type RedeemQuoteInput,
  type RepayInput,
  type RepayQuoteInput,
  type TxAction,
  type TxPlan,
  type VaultSummary,
} from "@bima-labs/vaults-sdk";
import {
  executePlan,
  type ExecutePlanOptions,
  type ExecutePlanResult,
} from "@bima-labs/vaults-sdk/viem";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { Address, Hash } from "viem";
import { useWalletClient } from "wagmi";
import { bimaKeys } from "./keys.js";
import { useBimaClient } from "./provider.js";

/** Vault list; refetches on window focus with a 30 s stale time. */
export function useBimaVaults(
  query: Omit<ListQuery, "signal"> = {},
  options: { enabled?: boolean } = {},
) {
  const client = useBimaClient();
  return useQuery<VaultSummary[], BimaError>({
    queryKey: bimaKeys.list(client.environment, query),
    queryFn: ({ signal }) => client.vaults.list({ ...query, signal }),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    enabled: options.enabled ?? true,
  });
}

/** One vault (with the user's position when `account` is set). */
export function useBimaVault(id: string | undefined, opts: { account?: Address | undefined } = {}) {
  const client = useBimaClient();
  return useQuery<VaultSummary, BimaError>({
    queryKey: bimaKeys.vault(client.environment, id ?? "0:", opts.account),
    queryFn: ({ signal }) =>
      client.vaults.get(id!, { ...(opts.account ? { account: opts.account } : {}), signal }),
    enabled: !!id,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export interface PlanInputs {
  deposit: DepositInput;
  claim: ClaimInput;
  repay: RepayInput;
  redeem: RedeemInput;
}

/** Seconds of margin: a plan is rebuilt this long before its `expiresAt`. */
const PLAN_MARGIN_S = 15;

/**
 * Builds a plan for `action`; pass `undefined` to disable (e.g. while the form is empty).
 * Rebuilds whenever the input changes and before the plan expires; never serves a plan past
 * its `expiresAt` (block time).
 */
export function useBimaPlan<A extends TxAction>(action: A, input: PlanInputs[A] | undefined) {
  const client = useBimaClient();
  const remainingMs = (plan: TxPlan | undefined) => {
    if (!plan) return 0;
    const now = getInternals(client).estimatedBlockTime(plan.chainId as ChainId);
    return Math.max(0, (plan.expiresAt - PLAN_MARGIN_S - now) * 1000);
  };
  const keyInput = input as
    { vaultId: string; account: string; amount?: string; shares?: string } | undefined;
  return useQuery<TxPlan, BimaError>({
    queryKey: keyInput
      ? bimaKeys.plan(client.environment, action, keyInput)
      : (["bima-vaults", client.environment, "plan", "disabled"] as const),
    queryFn: () => (client.tx[action] as (i: PlanInputs[A]) => Promise<TxPlan>)(input!),
    enabled: !!input,
    retry: false,
    gcTime: 0,
    staleTime: (q) => remainingMs(q.state.data as TxPlan | undefined),
    refetchInterval: (q) => {
      const data = q.state.data as TxPlan | undefined;
      return data ? Math.max(1_000, remainingMs(data)) : false;
    },
    refetchOnWindowFocus: true,
  });
}

export interface BimaExecuteState {
  status: "idle" | "pending" | "success" | "error";
  /** Transactions confirmed so far in the current execution. */
  step: number;
  error: BimaError | null;
  /** `getErrorInfo(error)`: category, retryable, silent and end-user wording. */
  errorInfo: ErrorInfo | null;
  hashes: Hash[];
  result: ExecutePlanResult["result"] | undefined;
}

/**
 * Executes plans with wagmi's wallet client (`@bima-labs/vaults-sdk/viem`), tracking progress and
 * invalidating every vault query of this environment once execution settles (on success, and
 * also after a failure part-way through, since earlier steps may already have changed state).
 */
export function useBimaExecute(
  options: Pick<ExecutePlanOptions, "mode" | "confirmations" | "force"> = {},
) {
  const client = useBimaClient();
  const queryClient = useQueryClient();
  const { data: walletClient } = useWalletClient();
  const [progress, setProgress] = useState<{ step: number; hashes: Hash[] }>({
    step: 0,
    hashes: [],
  });

  const mutation = useMutation<ExecutePlanResult, BimaError, TxPlan>({
    mutationFn: async (plan) => {
      if (!walletClient) {
        throw new BimaError(BimaErrorCode.WALLET_NOT_CONNECTED, "No wallet connected");
      }
      setProgress({ step: 0, hashes: [] });
      return executePlan({
        client,
        walletClient: walletClient as unknown as ExecutePlanOptions["walletClient"],
        plan,
        ...options,
        onStep: (i, hash) => setProgress((p) => ({ step: i + 1, hashes: [...p.hashes, hash] })),
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: bimaKeys.all(client.environment) }),
  });

  const execute = useCallback((plan: TxPlan) => mutation.mutateAsync(plan), [mutation]);
  const state: BimaExecuteState = {
    status: mutation.status,
    step: progress.step,
    error: mutation.error ?? null,
    errorInfo: mutation.error ? getErrorInfo(mutation.error) : null,
    hashes: progress.hashes,
    result: mutation.data?.result,
  };
  return { execute, reset: mutation.reset, ...state };
}

export interface QuoteInputs {
  deposit: Omit<DepositQuoteInput, "signal">;
  claim: Omit<ClaimQuoteInput, "signal">;
  repay: Omit<RepayQuoteInput, "signal">;
  redeem: Omit<RedeemQuoteInput, "signal">;
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (ms <= 0) {
      setDebounced(value);
      return;
    }
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return ms <= 0 ? value : debounced;
}

/**
 * Read-only quote for `action` (expected amounts, no pass/fail checks); pass `undefined` to
 * disable. Input changes are debounced (`debounceMs`, default 300) so typing doesn't fire a
 * read per keystroke; the previous quote stays visible while the next one loads, and quotes
 * refresh every 30 s.
 */
export function useBimaQuote<A extends TxAction>(
  action: A,
  input: QuoteInputs[A] | undefined,
  options: { debounceMs?: number } = {},
) {
  const client = useBimaClient();
  const keyInput = input as
    { vaultId: string; account?: string; amount?: string; shares?: string } | undefined;
  const key = keyInput ? bimaKeys.quote(client.environment, action, keyInput) : undefined;
  // Debounce the (stable, serialized) key rather than the input object, whose identity may
  // change on every render. Once the key settles, `input` is exactly what it describes.
  const keyString = key ? JSON.stringify(key) : undefined;
  const debouncedKey = useDebounced(keyString, options.debounceMs ?? 300);
  const ready = !!input && keyString !== undefined && debouncedKey === keyString;
  return useQuery<Quote, BimaError>({
    queryKey: ready
      ? key!
      : (["bima-vaults", client.environment, "quote", "pending", action] as const),
    queryFn: ({ signal }) =>
      (client.quote[action] as (i: QuoteInputs[A] & { signal?: AbortSignal }) => Promise<Quote>)({
        ...(input as QuoteInputs[A]),
        signal,
      }),
    enabled: ready,
    retry: (count, err) => err.retryable && count < 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}
