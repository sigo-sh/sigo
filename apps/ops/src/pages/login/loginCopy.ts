/** 登录第一步的错误文案：只按可行动的类别区分，不泄露账号是否存在。 */
export function startErrorText(code: string): string {
  switch (code) {
    case "TURNSTILE_FAILED":
      return "The verification check failed. Try it again.";
    case "TOO_MANY_REQUESTS":
      return "Too many attempts. Wait a minute and try again.";
    case "SERVICE_UNAVAILABLE":
      return "Sign-in is unavailable right now. Try again later.";
    default:
      return "Couldn’t send the code. Try again.";
  }
}
