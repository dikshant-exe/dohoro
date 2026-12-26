// Same event shape as the in-app recorder. Sensitive values are dropped here,
// before anything leaves the page.
(() => {
  if (window.__donceRecorder) return;
  // Tell the portal's built-in recorder to stand down, so nothing is recorded twice.
  document.documentElement.dataset.donceExtension = "on";
  const SENSITIVE = /(pass|pwd|secret|token|api[-_ ]?key|otp|one[-_ ]?time|auth|session|cookie|credit|card|cvv|cvc|security[-_ ]?code|(?<![a-z])pin(?![a-z])|ssn|private)/i;
  const emitted = new Map();
  const timers = new Map();

  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const label =
      el.getAttribute("aria-label") ||
      (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() : "") ||
      el.closest("label")?.textContent?.trim() ||
      "";
    const text = (el.textContent || "").trim().slice(0, 200) || undefined;
    return {
      tag,
      role: el.getAttribute("role") || (tag === "button" ? "button" : tag === "a" ? "link" : undefined),
      name: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 200) || undefined,
      label: label || undefined,
      testId: el.getAttribute("data-testid") || undefined,
      type: el.getAttribute("type") || undefined,
      placeholder: el.getAttribute("placeholder") || undefined,
      href: tag === "a" ? el.href : undefined,
      nameAttr: el.getAttribute("name") || undefined,
      text,
    };
  };

  const send = (event) =>
    chrome.runtime.sendMessage({
      type: "event",
      event: { redacted: false, ...event, ts: new Date().toISOString(), origin: location.origin, url: location.href },
    });

  const record = (el) => {
    if (!el?.matches?.("input,textarea,select")) return;
    if (["checkbox", "radio", "file", "hidden", "submit", "button"].includes(el.type)) return;
    clearTimeout(timers.get(el));
    if (emitted.get(el) === el.value) return;
    emitted.set(el, el.value);
    const target = describe(el);
    const hay = [target.nameAttr, target.label, target.placeholder].filter(Boolean).join(" ");
    if (el.type === "password" || SENSITIVE.test(hay)) {
      return send({ type: "fill", target, redacted: true, redactionReason: "sensitive field" });
    }
    if (target.tag === "select") {
      // The option list is not a label.
      target.text = target.name = undefined;
      return send({ type: "select", target, value: el.value });
    }
    target.text = target.name = undefined;
    send({ type: "fill", target, value: el.value });
  };

  const onClick = (e) => {
    const el = e.target.closest?.("a,button,[role=button],input[type=submit]");
    if (el) send({ type: "click", target: describe(el) });
  };
  const onInput = (e) => {
    clearTimeout(timers.get(e.target));
    timers.set(e.target, setTimeout(() => record(e.target), 450));
  };
  const onChange = (e) => record(e.target);

  addEventListener("click", onClick, true);
  addEventListener("input", onInput, true);
  addEventListener("change", onChange, true);
  window.__donceRecorder = true;

  const badge = document.createElement("div");
  badge.textContent = "● Dohoro recording";
  badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:2147483647;background:#b91c1c;color:#fff;font:600 12px system-ui;padding:6px 10px;border-radius:999px;pointer-events:none";
  document.documentElement.append(badge);

  chrome.runtime.onMessage.addListener(function stopListener(msg) {
    if (msg.type !== "stop") return;
    removeEventListener("click", onClick, true);
    removeEventListener("input", onInput, true);
    removeEventListener("change", onChange, true);
    chrome.runtime.onMessage.removeListener(stopListener);
    badge.remove();
    window.__donceRecorder = false;
    delete document.documentElement.dataset.donceExtension;
  });

  send({ type: "navigate", target: { tag: "document" } });
})();
