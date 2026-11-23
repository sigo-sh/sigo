/**
 * SIGLA-1731：访客关注 → 扫码兑换 → 设名 → 原目标主动关注/取关；本人编辑与不确定写核对。
 * 真实路由/provider/设备存储/users controller；只替外部 HTTP/WS，不注入恒定登录或 mock 业务 hook。
 * 访客前提由 public-users config 保证，写请求断到方法/路径/body/Bearer，公开请求始终无凭据。
 */
import { expect, test } from "../fixtures/test";
import { installProfileUserMock } from "../users/profileUserMock";

test("访客取消扫码保留目标；登录设名后主动关注与取关并刷新计数", async ({ page }) => {
  const mock = await installProfileUserMock(page);
  await page.goto("/en-US/users/target-user");
  await page.getByTestId("public-user-follow-entry").click();
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/users\/target-user$/);
  await expect(page.getByTestId("public-user-name")).toHaveText("bob");
  await page.getByTestId("public-user-follow-entry").click();
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await mock.approve();
  await page.getByTestId("public-user-setup-username").click();
  await page.getByTestId("profile-username-input").fill("@@");
  await expect(page.getByTestId("profile-username-save")).toBeDisabled();
  await page.getByTestId("profile-username-input").fill("ALIce");
  await page.getByTestId("profile-username-check").click();
  await expect(page.getByTestId("username-available")).toBeVisible();
  await page.getByTestId("profile-username-save").click();
  await expect(page.getByTestId("profile-edit-dialog")).toHaveCount(0);
  await expect(page.getByTestId("public-user-follow")).toBeEnabled();
  expect(mock.writes.filter((write) => write.path.startsWith("/me/following/"))).toEqual([]);
  await expect(page).toHaveURL(/\/users\/target-user$/);
  await page.getByTestId("public-user-follow").click();
  await expect(page.getByTestId("public-user-followers-list")).toHaveText("1 Followers");
  await page.reload();
  await expect(page.getByTestId("public-user-follow")).toHaveText("Following");
  await page.getByTestId("public-user-follow").click();
  await expect(page.getByTestId("public-user-followers-list")).toHaveText("0 Followers");
  expect(mock.writes.filter((write) => write.path.startsWith("/me/following/"))).toEqual([
    {
      method: "PUT",
      path: "/me/following/target-user",
      body: "",
      authorization: `Bearer ${"u".repeat(43)}`,
    },
    {
      method: "DELETE",
      path: "/me/following/target-user",
      body: "",
      authorization: `Bearer ${"u".repeat(43)}`,
    },
  ]);
  expect(mock.writes.find((write) => write.path === "/me/username")?.body).toBe(
    '{"username":"alice"}',
  );
  expect(mock.publicReads.every((value) => value === undefined)).toBe(true);
});

test("Settings 的 Username / Profile 行从扫码身份进入；本人编辑、改名冷却与未知写结果可核对", async ({
  page,
}) => {
  const mock = await installProfileUserMock(page);
  await page.goto("/en-US/settings/account");
  // 登出态点 Username 行唤起登录框；扫码批准后同一行变为可点。
  await page.getByTestId("settings-username-action").click();
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await mock.approve();
  await page.getByTestId("settings-username-action").click();
  await page.getByTestId("profile-username-input").fill("taken");
  await page.getByTestId("profile-username-save").click();
  await expect(page.getByTestId("profile-write-error")).toBeVisible();
  await page.getByTestId("profile-username-input").fill("alice");
  await page.getByTestId("profile-username-save").click();
  await expect(page.getByTestId("profile-edit-dialog")).toHaveCount(0);
  await expect(page.getByTestId("settings-username-action")).toContainText("@alice");

  // 编辑资料只在 Settings 的 Profile 行（SIGLA-2089：个人页「Edit profile」跳这里）。
  await page.getByTestId("settings-profile-action").click();
  await page.getByTestId("profile-display-name").fill("Public Alice");
  mock.loseNextProfileAck();
  await page.getByTestId("profile-edit-save").click();
  await expect(page.getByTestId("profile-write-unconfirmed")).toBeVisible();
  await expect(page.getByTestId("profile-display-name")).toHaveValue("Public Alice");
  await page.getByTestId("profile-write-check").click();
  await expect(page.getByTestId("profile-edit-dialog")).toHaveCount(0);
  await expect(page.getByTestId("settings-profile-action")).toContainText("Public Alice");
  expect(
    mock.writes.filter((write) => write.method === "PATCH").map((write) => write.body),
  ).toEqual(['{"displayName":"Public Alice"}']);

  // 头像：类型 / 大小在客户端即时拦下（不发请求）；合法图片裁成 WebP 上传；Remove 回默认。
  await page.getByTestId("settings-profile-action").click();
  const input = page.getByTestId("profile-avatar-input");
  await input.setInputFiles({
    name: "a.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("GIF89a"),
  });
  await expect(page.getByTestId("profile-avatar-error")).toContainText("JPG, PNG or WebP");
  await input.setInputFiles({
    name: "big.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  });
  await expect(page.getByTestId("profile-avatar-error")).toContainText("2 MB");
  expect(mock.writes.some((write) => write.path === "/me/avatar")).toBe(false);
  await input.setInputFiles({
    name: "ok.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.getByTestId("profile-avatar-remove")).toBeVisible();
  await expect(page.getByTestId("profile-avatar-preview")).toHaveAttribute(
    "src",
    "https://media.test/avatars/self-user/1.webp",
  );
  expect(mock.writes.filter((write) => write.path === "/me/avatar").map((w) => w.method)).toEqual([
    "POST",
  ]);
  await page.getByTestId("profile-avatar-remove").click();
  await expect(page.getByTestId("profile-avatar-remove")).toHaveCount(0);
  await expect(page.getByTestId("profile-avatar-preview")).toHaveAttribute(
    "src",
    "/avatars/default.png",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("profile-edit-dialog")).toHaveCount(0);

  // 改名冷却：服务端拒绝时保留输入、不改显示。
  await page.getByTestId("settings-username-action").click();
  await page.getByTestId("profile-username-input").fill("renamed");
  await page.getByTestId("profile-username-save").click();
  await expect(page.getByTestId("profile-write-error")).toBeVisible();
  await expect(page.getByTestId("profile-username-input")).toHaveValue("renamed");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-username-action")).toContainText("@alice");

  // 本人主页：读到刚写的资料，只有编辑 / 分享，没有关注；交易表现未公开时不露地址。
  await page.goto("/en-US/users/self-user");
  await expect(page.getByTestId("public-user-name")).toHaveText("Public Alice");
  await expect(page.getByTestId("public-user-username")).toHaveText("@alice");
  await expect(page.getByTestId("public-user-edit")).toHaveAttribute(
    "href",
    "/en-US/settings/account",
  );
  await expect(page.getByTestId("public-user-follow")).toHaveCount(0);
  await expect(page.getByTestId("public-user-page")).not.toContainText(ADDRESS);
});

const ADDRESS = "0x1111111111111111111111111111111111111111";

test("会话失效只退出个性化状态，公开目标继续可读且可主动重登", async ({ page }) => {
  const mock = await installProfileUserMock(page, "alice");
  await page.goto("/en-US/users/target-user");
  await page.getByTestId("public-user-follow-entry").click();
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await mock.approve();
  await expect(page.getByTestId("public-user-follow")).toBeEnabled();
  mock.expire();
  // 刷新页面 = 用 refresh token 恢复会话，被拒即会话失效。
  await page.reload();
  await expect(page.getByTestId("public-user-session-expired")).toBeVisible();
  await expect(page.getByTestId("public-user-follow-entry")).toBeVisible();
  await expect(page.getByTestId("public-user-name")).toHaveText("bob");
  await expect(page).toHaveURL(/\/users\/target-user$/);
  await expect(page.getByTestId("pairing-login-dialog")).toHaveCount(0);
  expect(mock.writes.filter((write) => write.path.startsWith("/me/following/"))).toEqual([]);
});
