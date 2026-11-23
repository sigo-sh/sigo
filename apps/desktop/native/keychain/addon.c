// 执行器自己的 Keychain 条目（规格 `docs/bot/desktop-node.md` §2，ADR-0262 §1）：节点私钥。
//
// 只在执行器（utilityProcess）里加载：条目由执行器进程创建，ACL 默认只信创建它的程序，main 与沙箱子进程读它会弹框。
// 执行器目录禁用 child_process（不能借 `/usr/bin/security`），故直接调 Security.framework 的 SecItem*。
//
// 导出：get(service, account) → string | null；set(service, account, value)；delete(service, account)。
// 值是短 ASCII（PKCS#8 的 base64url），按 UTF-8 存取。
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

#define MAX_ARG 4096

static int read_string(napi_env env, napi_value value, char *out, size_t size) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, out, size, &length) != napi_ok) return -1;
  return length < size - 1 ? 0 : -1;
}

static CFMutableDictionaryRef base_query(const char *service, const char *account) {
  CFMutableDictionaryRef query = CFDictionaryCreateMutable(
      NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFStringRef cfService = CFStringCreateWithCString(NULL, service, kCFStringEncodingUTF8);
  CFStringRef cfAccount = CFStringCreateWithCString(NULL, account, kCFStringEncodingUTF8);
  CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(query, kSecAttrService, cfService);
  CFDictionarySetValue(query, kSecAttrAccount, cfAccount);
  CFRelease(cfService);
  CFRelease(cfAccount);
  return query;
}

static int read_args(napi_env env, napi_callback_info info, size_t expected, char args[][MAX_ARG]) {
  napi_value argv[3];
  size_t argc = 3;
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < expected) {
    napi_throw_type_error(env, NULL, "keychain: wrong arguments");
    return -1;
  }
  for (size_t index = 0; index < expected; index++) {
    if (read_string(env, argv[index], args[index], MAX_ARG) != 0) {
      napi_throw_type_error(env, NULL, "keychain: argument must be a short string");
      return -1;
    }
  }
  return 0;
}

static void throw_status(napi_env env, const char *what, OSStatus status) {
  char message[128];
  snprintf(message, sizeof message, "keychain %s failed: %d", what, (int)status);
  napi_throw_error(env, NULL, message);
}

static napi_value keychain_get(napi_env env, napi_callback_info info) {
  char args[2][MAX_ARG];
  if (read_args(env, info, 2, args) != 0) return NULL;
  CFMutableDictionaryRef query = base_query(args[0], args[1]);
  CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
  CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching(query, &result);
  CFRelease(query);
  napi_value out;
  if (status == errSecItemNotFound) {
    napi_get_null(env, &out);
    return out;
  }
  if (status != errSecSuccess || result == NULL) {
    throw_status(env, "get", status);
    return NULL;
  }
  CFDataRef data = (CFDataRef)result;
  napi_create_string_utf8(env, (const char *)CFDataGetBytePtr(data), (size_t)CFDataGetLength(data),
                          &out);
  CFRelease(result);
  return out;
}

static napi_value keychain_delete(napi_env env, napi_callback_info info) {
  char args[2][MAX_ARG];
  if (read_args(env, info, 2, args) != 0) return NULL;
  CFMutableDictionaryRef query = base_query(args[0], args[1]);
  OSStatus status = SecItemDelete(query);
  CFRelease(query);
  if (status != errSecSuccess && status != errSecItemNotFound) throw_status(env, "delete", status);
  return NULL;
}

static napi_value keychain_set(napi_env env, napi_callback_info info) {
  char args[3][MAX_ARG];
  if (read_args(env, info, 3, args) != 0) return NULL;
  // 先删再加：换节点（重新接入）时整条换掉，不留旧私钥。
  CFMutableDictionaryRef query = base_query(args[0], args[1]);
  SecItemDelete(query);
  CFDataRef value = CFDataCreate(NULL, (const UInt8 *)args[2], (CFIndex)strlen(args[2]));
  CFDictionarySetValue(query, kSecValueData, value);
  // 只在本机解锁后可用、不随备份迁移到别的 Mac。
  CFDictionarySetValue(query, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly);
  OSStatus status = SecItemAdd(query, NULL);
  CFRelease(value);
  CFRelease(query);
  if (status != errSecSuccess) throw_status(env, "set", status);
  return NULL;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"get", NULL, keychain_get, NULL, NULL, NULL, napi_default, NULL},
      {"set", NULL, keychain_set, NULL, NULL, NULL, napi_default, NULL},
      {"delete", NULL, keychain_delete, NULL, NULL, NULL, napi_default, NULL},
  };
  napi_define_properties(env, exports, 3, props);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
