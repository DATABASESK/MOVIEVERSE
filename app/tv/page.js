"use client";

/**
 * TV receiver page: open this on the TV (browser or Movie Verse TV app),
 * enter the 6-letter code shown on the phone (or arrive via QR link
 * /tv?code=XXXXXX). The phone then sends the movie and acts as remote.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CAST_PREFIX, loadPeerJs } from "@/components/CastToTV/castPeer";

export default function TvReceiverPage() {
  const [code, setCode] = useState("");
  const [status, setStatus] = useState(
    "Enter the code shown on your phone to connect this TV."
  );
  const [connecting, setConnecting] = useState(false);
  const peerRef = useRef(null);

  const connect = useCallback(async (rawCode) => {
    const castCode = (rawCode || code).trim().toUpperCase();
    if (!castCode) {
      setStatus("Enter the 6-letter code from your phone.");
      return;
    }
    setConnecting(true);
    setStatus("Connecting to your phone…");
    try {
      const Peer = await loadPeerJs();
      const peer = new Peer();
      peerRef.current = peer;
      peer.on("open", () => {
        const conn = peer.connect(CAST_PREFIX + castCode, { reliable: true });
        conn.on("open", () => {
          setStatus("Connected! Waiting for the movie from your phone… 📺");
          conn.send({ type: "hello", device: "TV" });
        });
        conn.on("data", (msg) => {
          if (msg?.type === "open" && msg.path) {
            window.location.href = msg.path;
          }
        });
        conn.on("close", () => {
          setConnecting(false);
          setStatus("Phone disconnected. Enter the code to reconnect.");
        });
        conn.on("error", () => {
          setConnecting(false);
          setStatus("Connection lost. Please try again.");
        });
      });
      peer.on("error", (err) => {
        setConnecting(false);
        setStatus(
          err.type === "peer-unavailable"
            ? "Code not found. Check the code — and keep the phone page open."
            : "Could not connect. Check the TV internet and retry."
        );
      });
    } catch (e) {
      setConnecting(false);
      setStatus("Cast could not load on this TV browser.");
    }
  }, [code]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get("code");
    if (codeParam) {
      setCode(codeParam.toUpperCase());
      connect(codeParam);
    }
    return () => {
      if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 pt-32 pb-16">
      <div className="w-full max-w-xl bg-[#1b1a24] text-slate-100 rounded-2xl p-8 text-center shadow-2xl">
        <div className="text-6xl mb-3">📺</div>
        <h1 className="text-3xl font-extrabold mb-2">Movie Verse on TV</h1>
        <p className="text-slate-400 mb-6">
          On your phone, open a movie and tap <b className="text-slate-200">Cast to TV</b>.
          Then enter the code here — your phone becomes the remote.
        </p>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === "Enter") connect(); }}
          placeholder="ABC123"
          maxLength={6}
          autoFocus
          className="w-full bg-[#2a2938] rounded-xl px-4 py-4 text-center text-4xl font-extrabold tracking-[0.35em] uppercase outline-none focus:ring-2 focus:ring-[#e50914]"
        />
        <button
          type="button"
          onClick={() => connect()}
          disabled={connecting}
          className="mt-4 w-full bg-[#e50914] hover:bg-[#f6121d] disabled:opacity-50 text-white text-xl font-bold rounded-xl px-4 py-4"
        >
          {connecting ? "Connecting…" : "Connect TV"}
        </button>
        <p className="mt-4 text-slate-300">{status}</p>
      </div>
    </div>
  );
}
