export const ARTWORK_PRESETS = [
  { id: "01", src: "/coins/01.png", name: "Hull" },
  { id: "02", src: "/coins/02.png", name: "Slipway" },
  { id: "03", src: "/coins/03.png", name: "Inspection plate" },
  { id: "04", src: "/coins/04.png", name: "Hand plane" },
  { id: "05", src: "/coins/05.png", name: "Compass" },
  { id: "06", src: "/coins/06.png", name: "Anvil" },
  { id: "07", src: "/coins/07.png", name: "Twine" },
  { id: "08", src: "/coins/08.png", name: "Basin" },
] as const;

export type ArtworkId = (typeof ARTWORK_PRESETS)[number]["id"];

export function artworkById(id: string) {
  return ARTWORK_PRESETS.find((preset) => preset.id === id) ?? ARTWORK_PRESETS[0];
}
