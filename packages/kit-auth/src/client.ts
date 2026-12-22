export {
  createAuthClient,
  type AuthAction,
  type AuthClient,
  type AuthClientOptions,
  type AuthErrorCode,
  type AuthField,
  type AuthResult,
  type AuthSnapshot,
  type AuthState,
  type ClientError,
  type CodePurpose,
  type FetchLike,
  type MethodsView,
  type SessionView,
} from "./auth-client.ts";
export { createFakeAuthClient, type FakeAuthClient, type FakeAuthOptions } from "./fake-client.ts";
export {
  isLeavingDocument,
  openFreshDocument,
  openFreshOnPersonChange,
  type PersonChangeOptions,
} from "./fresh-document.ts";
