export declare const DESKTOP_DOWNLOAD_ORIGIN: string;

export declare function desktopAppIdentity(network?: string): {
  network: "testnet" | "mainnet";
  appId: string;
  productName: string;
  packageName: string;
  artifactSlug: string;
  deepLinkScheme: string;
  updateFeedUrl: string;
};
