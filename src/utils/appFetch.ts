/**
 * Requests to our own Netlify functions. Apart from ./common, which brings the Uniswap maths: the
 * first screen needs these and nothing else from there.
 */
export function getAppUrl() {
  if (typeof window !== "undefined" && !window.location.host.includes("localhost")) {
    return `${window.location.protocol}//${window.location.host}`;
  }
  return import.meta.env.VITE_WEBSITE_URL || "https://deep-pm.netlify.app";
}

/**
 * GET one of our Netlify functions and parse its JSON, throwing on a non-2xx.
 *
 * The `!response.ok` check is the whole point. Netlify answers a crashed function with a JSON error
 * body (`{errorType, errorMessage, trace}`), which `response.json()` parses perfectly happily — so
 * without this, a 502 resolves as a *successful* query whose data merely has every expected field
 * missing. That is how a total backend outage rendered as an innocuous "No price history yet" empty
 * state on every chart rather than an error. Throwing instead lets React Query surface `error`, and
 * each contest tab already renders `ErrorPanel title="Market data could not be loaded"`.
 */
export async function fetchAppJson<T>(
  functionName: string,
  searchParams?: Record<string, string>,
): Promise<T> {
  return (await (await fetchAppResponse(functionName, searchParams)).json()) as T;
}

/** The same request, for a caller that also needs its headers. Throws on a non-2xx. */
export async function fetchAppResponse(
  functionName: string,
  searchParams?: Record<string, string>,
  init?: RequestInit,
): Promise<Response> {
  const search = searchParams ? `?${new URLSearchParams(searchParams)}` : "";
  const response = await fetch(`${getAppUrl()}/.netlify/functions/${functionName}${search}`, init);

  if (!response.ok) {
    // Our own functions report `{ error }`; a crashed one gets Netlify's `{ errorMessage }`.
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      errorMessage?: string;
    };
    throw new Error(body.error ?? body.errorMessage ?? `The server could not answer (error ${response.status}). Try again in a moment.`);
  }

  return response;
}
