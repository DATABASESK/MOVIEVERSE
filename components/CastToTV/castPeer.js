// Shared helpers for Send-to-TV (phone remote <-> TV receiver).
// Peer-to-peer via PeerJS: no account, API key or env variable needed.
export const CAST_PREFIX = "movieverse-cast-";

let peerJsPromise = null;
export function loadPeerJs() {
  if (typeof window === "undefined") return Promise.reject(new Error("ssr"));
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerJsPromise) {
    peerJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src =
        "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";
      script.async = true;
      script.onload = () =>
        window.Peer ? resolve(window.Peer) : reject(new Error("PeerJS failed"));
      script.onerror = () => reject(new Error("PeerJS failed to load"));
      document.head.appendChild(script);
    });
  }
  return peerJsPromise;
}

export function makeCastCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}
