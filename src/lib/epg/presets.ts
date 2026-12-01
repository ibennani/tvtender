// Free public XMLTV feeds that work well alongside an Xtream provider's own guide.
// epgshare01 ids use the same "Name.us2" style many providers use; i.mjh.nz covers the
// free streaming apps (Roku, Pluto, Samsung TV Plus) that providers re-broadcast.
export const GUIDE_PRESETS = [
  { key: "epgshare-us", name: "epgshare01 · US cable", url: "https://epgshare01.online/epgshare01/epg_ripper_US2.xml.gz", size: "7 MB" },
  { key: "epgshare-us-locals", name: "epgshare01 · US local stations", url: "https://epgshare01.online/epgshare01/epg_ripper_US_LOCALS1.xml.gz", size: "55 MB" },
  { key: "epgshare-us-sports", name: "epgshare01 · US sports", url: "https://epgshare01.online/epgshare01/epg_ripper_US_SPORTS1.xml.gz", size: "1 MB" },
  { key: "epgshare-fanduel", name: "epgshare01 · FanDuel regional sports", url: "https://epgshare01.online/epgshare01/epg_ripper_FANDUEL1.xml.gz", size: "0.1 MB" },
  { key: "epgshare-uk", name: "epgshare01 · UK", url: "https://epgshare01.online/epgshare01/epg_ripper_UK1.xml.gz", size: "3 MB" },
  { key: "epgshare-ca", name: "epgshare01 · Canada", url: "https://epgshare01.online/epgshare01/epg_ripper_CA2.xml.gz", size: "7 MB" },
  { key: "roku", name: "Roku Channel (i.mjh.nz)", url: "https://i.mjh.nz/Roku/all.xml.gz", size: "3 MB" },
  { key: "pluto-us", name: "Pluto TV US (i.mjh.nz)", url: "https://i.mjh.nz/PlutoTV/us.xml.gz", size: "1 MB" },
  { key: "samsung-us", name: "Samsung TV Plus US (i.mjh.nz)", url: "https://i.mjh.nz/SamsungTVPlus/us.xml.gz", size: "0.5 MB" },
] as const;
