# @bima-labs/vaults-sdk-react

React hooks for [`@bima-labs/vaults-sdk`](../sdk), built on TanStack Query and wagmi.

```sh
npm i @bima-labs/vaults-sdk @bima-labs/vaults-sdk-react viem wagmi @tanstack/react-query
```

Peers: React ≥ 18, wagmi 2 or 3, TanStack Query 5, viem 2.

```tsx
<BimaVaultsProvider client={createBimaVaults({ environment: "mainnet", rpc })}>
  <App />
</BimaVaultsProvider>
```

- `useBimaVaults(query)` — vault list (30 s stale time, refetch on focus)
- `useBimaVault(id, { account })` — one vault with the user's position
- `useBimaPlan(action, input | undefined)` — a plan, rebuilt on input change and before it expires
- `useBimaExecute()` — `{ execute(plan), status, step, error, hashes, result }` via wagmi's wallet client

See the [React guide](../../docs/guides/react.md). No UI components are included; see
`examples/react-wagmi-wallet` for a reference screen.

## License

MIT © 2026 Bima Labs. See [LICENSE](LICENSE).
