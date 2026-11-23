import {
  PortfolioInfoRepository,
  type PortfolioInfoClient,
} from "../../infrastructure/PortfolioInfoRepository";

export interface PortfolioRuntime {
  readonly info: PortfolioInfoRepository;
}

export interface PortfolioRuntimeDeps {
  readonly infoClient: PortfolioInfoClient;
}

export function createPortfolioRuntime(deps: PortfolioRuntimeDeps): PortfolioRuntime {
  return {
    info: new PortfolioInfoRepository(deps.infoClient),
  };
}
