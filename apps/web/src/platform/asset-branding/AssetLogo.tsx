import { useState, type ReactNode } from "react";

import type { AssetLogoIdentity } from "@sigla/asset-branding";

import { isAssetLogoLoaded, markAssetLogoLoaded } from "./loadedAssetLogos";
import { useAssetLogo } from "./useAssetLogo";

function RemoteAssetLogo({
  url,
  size,
  onError,
}: {
  readonly url: string;
  readonly size: number;
  readonly onError: () => void;
}) {
  const [isLoaded, setIsLoaded] = useState(() => isAssetLogoLoaded(url));

  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="absolute inset-0 rounded-full object-contain transition-opacity duration-100"
      style={{ opacity: isLoaded ? 1 : 0 }}
      onLoad={() => {
        markAssetLogoLoaded(url);
        setIsLoaded(true);
      }}
      onError={onError}
    />
  );
}

export function AssetLogo({
  identity,
  size,
  fallback,
}: {
  readonly identity: AssetLogoIdentity | undefined;
  readonly size: number;
  readonly fallback: ReactNode;
}) {
  const logo = useAssetLogo(identity);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = logo.status === "ready" ? logo.url : null;
  const hasFailed = url !== null && failedUrl === url;
  const showFallback = logo.status === "missing" || logo.status === "error" || hasFailed;

  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {showFallback ? fallback : <span className="bg-fill-2 absolute inset-0 rounded-full" />}
      {url !== null && !hasFailed ? (
        <RemoteAssetLogo key={url} url={url} size={size} onError={() => setFailedUrl(url)} />
      ) : null}
    </span>
  );
}
