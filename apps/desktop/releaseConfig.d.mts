export declare function desktopReleaseConfig(
  env?: Record<string, string | undefined>,
  platform?: string,
): {
  version: string | undefined;
  mac: { identity: null | undefined; notarize: boolean };
  win: {
    azureSignOptions:
      | {
          publisherName: string;
          endpoint: string;
          codeSigningAccountName: string;
          certificateProfileName: string;
        }
      | undefined;
  };
};
