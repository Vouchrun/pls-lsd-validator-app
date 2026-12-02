import { getAllRpcUrls } from "config/env";

type RpcError = { code: number; message: string };
type RpcResponse<T> = {
  jsonrpc: string;
  id: number;
  result?: T;
  error?: RpcError;
};

// Cache the last working endpoint index so repeat calls start where the
// previous one succeeded, mirroring the beacon fallback helper.
let currentRpcIndex = 0;

/**
 * Executes a JSON-RPC call with fallback across the configured RPC list.
 * The order matches the rest of the app: custom RPC (if set) first, then the
 * chain defaults from the app config.
 *
 * @param method JSON-RPC method, e.g. 'eth_getBalance'
 * @param params Method parameters
 * @returns The `result` field of the first successful response
 * @throws Error if every endpoint fails
 */
export async function fetchWithRpcFallback<T = any>(
  method: string,
  params: any[]
): Promise<T> {
  const rpcUrls = getAllRpcUrls();

  if (!rpcUrls || rpcUrls.length === 0) {
    throw new Error("No RPC URLs configured");
  }

  if (currentRpcIndex >= rpcUrls.length) {
    currentRpcIndex = 0;
  }

  let lastError: unknown;

  for (let i = 0; i < rpcUrls.length; i++) {
    const index = (currentRpcIndex + i) % rpcUrls.length;
    const rpcUrl = rpcUrls[index];

    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${rpcUrl}`);
      }

      const json: RpcResponse<T> = await response.json();

      if (json.error) {
        throw new Error(`${json.error.message} (${json.error.code})`);
      }

      currentRpcIndex = index;
      return json.result as T;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("All RPC endpoints failed");
}
