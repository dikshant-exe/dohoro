/**
 * A shared workflow must not carry what was typed into a page. Forms that submit by address put it
 * after "?" or "#", so that part is removed. A "{{input}}" placeholder is kept: it holds no data.
 */
const HOLDER = /\{\{.+?\}\}|%7B%7B.+?%7D%7D/i;

function clean(address: string): string {
  const [, head, query, hash] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(address) ?? [];
  if (head === undefined) return address;
  const kept = (query ?? "").slice(1).split("&").filter((part) => HOLDER.test(part));
  // "#/clients" is how some sites name their pages; anything else after "#" is dropped.
  const page = hash?.startsWith("#/") ? hash.split("?")[0]! : "";
  return head + (kept.length ? `?${kept.join("&")}` : "") + page;
}

export function withoutAddressData<T>(input: T): { value: T; removed: boolean } {
  let removed = false;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      // Addresses stand alone or inside a CSS selector such as a[href="…"].
      return v.replace(/https?:\/\/[^\s"'\]]+|(?<=href=["'])[^"']+/g, (address) => {
        const next = clean(address);
        if (next !== address) removed = true;
        return next;
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(input) as T, removed };
}
