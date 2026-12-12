"use client";

import { useEffect, useState } from "react";
import { useWatchContext } from "@/context/Watch";
import { useWatchSettingContext } from "@/context/WatchSetting";
import Option from "./Option";
import Server from "./Server";
import TheaterOverlay from "./TheaterOverlay";
import WatchParty from "@/components/WatchParty/WatchParty";
import CastToTV from "@/components/CastToTV/CastToTV";

const MainVideo = () => {
  const { watchInfo, MovieInfo } = useWatchContext();
  const { watchSetting } = useWatchSettingContext();
  // Watch Party "Start Together" reloads the embed player for everyone at
  // the same moment by remounting the iframe.
  const [partyRestartKey, setPartyRestartKey] = useState(0);
  const [seekSeconds, setSeekSeconds] = useState(0);

  useEffect(() => {
    const onPartyRestart = () => { setSeekSeconds(0); setPartyRestartKey((k) => k + 1); };
    const onPartySeek = (e) => {
      const sec = Math.max(0, Math.floor(e.detail?.seconds || 0));
      setSeekSeconds(sec);
      setPartyRestartKey((k) => k + 1);
    };
    window.addEventListener("movieverse:party-restart", onPartyRestart);
    window.addEventListener("movieverse:party-seek", onPartySeek);
    return () => {
      window.removeEventListener("movieverse:party-restart", onPartyRestart);
      window.removeEventListener("movieverse:party-seek", onPartySeek);
    };
  }, []);

  const playerSrc = watchInfo?.url
    ? seekSeconds > 0
      ? `${watchInfo.url}${watchInfo.url.includes("?") ? "&" : "?"}t=${seekSeconds}&start=${seekSeconds}`
      : watchInfo.url
    : watchInfo?.url;

  return (
    <>
      <div className="w-full bg-[#22212c] rounded-md p-2 !pb-0 flex flex-col">

        {/* Normal movie player */}
        <iframe
          key={partyRestartKey}
          src={playerSrc}
          className="aspect-video w-full"
          allowFullScreen
          loading="lazy"
          frameBorder="0"
          sandbox="allow-scripts allow-same-origin"
          allow="fullscreen; autoplay; encrypted-media; picture-in-picture"
          title={
            MovieInfo?.title ||
            MovieInfo?.name ||
            MovieInfo?.original_name ||
            MovieInfo?.original_title
          }
        />

        {/* Player options */}
        <Option />

        {/* Cast phone -> TV with phone remote */}
        <CastToTV />

        {/* Watch Party with friends */}
        <WatchParty />

        {/* Server selection */}
        <div className="shrink-0 min-h-[124px] bg-[#484460] text-slate-100 flex rounded-md overflow-hidden mt-4 shadow-[3px_13px_29px_0px_#48455fbd] max-[880px]:flex-col">
          <Server />
        </div>
      </div>

      {/* 3D Theater */}
      {watchSetting?.theater && <TheaterOverlay />}
    </>
  );
};

export default MainVideo;
