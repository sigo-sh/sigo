export declare const PACKAGED_FUSES: Readonly<{
  runAsNode: false;
  enableNodeOptionsEnvironmentVariable: false;
  enableNodeCliInspectArguments: false;
  grantFileProtocolExtraPrivileges: false;
  enableEmbeddedAsarIntegrityValidation: true;
  onlyLoadAppFromAsar: true;
  enableCookieEncryption: true;
}>;

export declare function packagedHardeningViolations(artifact: {
  fuseWire: Record<string, unknown>;
  resourceEntries: readonly string[];
  asarFiles: readonly string[];
}): string[];
