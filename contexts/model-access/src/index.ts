export type { CredentialBalance } from "./domain/value-objects/model/credentialBalance";
export type {
  CatalogModel,
  ModelPricing,
  BalanceCapability,
  ProviderCatalog,
  SpendLimitHint,
} from "./domain/value-objects/model/modelCatalog";
export type {
  AddCredentialRequest,
  AddCustomEndpointRequest,
  BotCredential,
  BotCredentialEndpoint,
  DiscoverModelsRequest,
  BotCredentialFailure,
  RemoveCredentialRequest,
  RotateCredentialRequest,
} from "./infrastructure/client/botCredentialApi";
export type {
  CredentialRemoval,
  OfferedProviderRow,
  SlotModelGroup,
} from "./application/client/modelChoice";
export {
  useAddBotCredential,
  useAddCustomEndpoint,
  useCustomEndpointsEnabled,
  useDiscoverEndpointModels,
  useBotCredentials,
  useBotCredentialWriting,
  useBotModelSlots,
  useRotateBotCredential,
  useSetBotModelSlots,
  useVerifyBotCredential,
  useDeleteBotCredential,
} from "./headless/hooks/useBotCredential";
export {
  useCredentialDisconnect,
  useRotationModelChoice,
} from "./headless/hooks/useCredentialChoices";
export type {
  CustomEndpointCredential,
  ModelCredential,
  ModelSlotChoice,
  ModelSlots,
  PresetModelCredential,
} from "./domain/entities/modelCredential";
export { modelAccessRuntimeSlot } from "./headless/providers/modelAccessRuntimeSlot";
export type {
  ModelAccessRuntime,
  OwnerSessionRef,
} from "./infrastructure/client/modelAccessRuntime";
