export const ARTWORK_PRESETS = [
  { id: "01", src: "/coins/01.png", label: "Hull" },
  { id: "02", src: "/coins/02.png", label: "Slipway" },
  { id: "03", src: "/coins/03.png", label: "Inspection plate" },
  { id: "04", src: "/coins/04.png", label: "Hand plane" },
  { id: "05", src: "/coins/05.png", label: "Compass" },
  { id: "06", src: "/coins/06.png", label: "Anvil" },
  { id: "07", src: "/coins/07.png", label: "Twine" },
  { id: "08", src: "/coins/08.png", label: "Basin" },
] as const;

export type ArtworkId = (typeof ARTWORK_PRESETS)[number]["id"];

export function isArtworkId(value: string): value is ArtworkId {
  return ARTWORK_PRESETS.some((item) => item.id === value);
}

export function artworkById(id: string) {
  return ARTWORK_PRESETS.find((preset) => preset.id === id) ?? ARTWORK_PRESETS[0];
}

export function chainArtworkId(id: string): string {
  return artworkById(id).id;
}
