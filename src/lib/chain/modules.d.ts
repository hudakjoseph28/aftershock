declare module "bs58" {
  const bs58: {
    encode(data: Uint8Array | number[]): string;
    decode(data: string): Uint8Array;
  };
  export default bs58;
}
