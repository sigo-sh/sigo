// https://bjmzass10a1.sg.larksuite.com/wiki/Oup9wc3q4i6TSxk7yF4l7jcDgyc

// 扩展 Window 接口以包含 appPrivy
declare global {
  interface Window {
    appPrivy?: {
      setMessage: (message: unknown) => void;
      sendMessage?: (message: unknown) => Promise<unknown>;
    };
  }
}

/**
 * 设置左上角按钮
 * @param
 * link 有值则自定义的左上角点击跳转，绝对路径，
 * icon 则自定义的左上角点击icon, 绝对路径，没传值则使用app默认返回icon
 */

export const setAppLeft = (link: string, icon: string): void => {
  window?.appPrivy?.setMessage({
    data: { link: link, icon: icon },
    function: "setAppLeft",
  });
};

/**
 * 设置页面title
 * @param
 * title 页面title信息 ,字符串
 */

export const setAppTitle = (title: string): void => {
  window?.appPrivy?.setMessage({
    // todo: 暂时留白处理
    data: "",
    function: "setAppTitle",
  });
};

/**
 * 设置右上角按钮
 * @param
 * set 数组
 * link 有值则自定义的左上角点击跳转，绝对路径，
 * icon 则自定义的左上角点击icon, 绝对路径，没传值则使用app默认返回icon
 */

export const setAppRight = (link: string, icon: string): void => {
  window?.appPrivy?.setMessage({
    data: { link: link, icon: icon },
    function: "setAppRight",
  });
};

/**
 * 获取登陆信息
 * @param
 */

export const getActiveAccount = async () => {
  try {
    const account = await window?.appPrivy?.sendMessage?.({
      function: "getActiveAccount",
      body: {},
    });

    // const account = JSON.stringify({
    //   clientAccountId: "main",
    //   ethAddress: "0xc1431c7C3056B6189836480A22e1954444789892",
    //   wallet: "MetaMask",
    //   walletIcon:"data:image/svg+xml;base64,PHN2c+",
    //   keys: {
    //     apiKey: {
    //       apiKey: "58bacd6f-aeb8-d575-bf5f-8a62a7a76088",
    //       passphrase: "MN5DkbzAOJl3BN_pfACWGA",
    //       secret: "-YHhLwaqcEfVLEq-K3eS1EBxaO4u4wL2mKoNl4-MhAc",
    //     },
    //     l2Key: {
    //       publicKey: "07762a59620c53e290d5c35c1057b2a1b935e7f9249f84f6829f31d3a1ad1b2a",
    //       publicKeyYCoordinate: "02b62b3a3ebb8da2246ffec543851c0a0115f41edb5ab26d2ee1226d1fb4c964",
    //       privateKey: "030b95e5f2931b51630d78456f5c1140dc12ddbb9058654b1d0713e6dece8c5d",
    //     },
    //   },
    // });

    return account;
  } catch {
    return "{}";
  }
};

/**
 * 跳转到指定页面
 * @param link
 * appTrade app交易页面
 * appAssets app资产页面
 * appDeposit app充值
 */

export const jumpLinkHandle = (link: string): void => {
  window?.appPrivy?.setMessage({
    data: link,
    function: "jumpLinkHandle",
  });
};

/**
 * 关闭页面
 * @param
 */

export const closeHandle = () => {
  window?.appPrivy?.setMessage({
    data: {},
    function: "close",
  });
};

/**
 * 获取app语种
 * @param
 */
export const getAppLanguage = async (): Promise<string> => {
  try {
    const language = await window?.appPrivy?.sendMessage?.({
      function: "getAppLanguage",
      body: {},
    });
    return typeof language === "string" ? language : "";
  } catch {
    return "";
  }
};

/**
 * 获取APP信息
 * @param
 */
export const getAppInfo = () => {
  try {
    const appInfo = window?.appPrivy?.sendMessage?.({
      function: "getAppInfo",
      body: {},
    });
    console.log("getIsAPP:", appInfo);
    return appInfo;
  } catch {
    return {};
  }
};

/**
 * 调用APP下载图片
 * @param
 * images 图片，base64格式
 */
export const setAppDownloadImages = (images = "") => {
  const base64imge = images.replace(/^data:image\/.*;base64,/, "");
  console.log("base64:", base64imge);
  base64imge &&
    window?.appPrivy?.setMessage({
      data: base64imge,
      function: "setAppDownloadImages",
    });
};

/**
 * 调用APP分享图片
 * @param
 * images 图片，base64格式
 */
export const setAppShareImages = (images = "") => {
  const base64imge = images.replace(/^data:image\/.*;base64,/, "");
  base64imge &&
    window?.appPrivy?.setMessage({
      data: base64imge,
      function: "setAppShareImages",
    });
};

/**
 * 调用APP图文分享
 * @param
 * text 分享文本内容
 * images 分享图片，base64格式，可选参数
 */
export const setAppShare = (text: string, images?: string) => {
  const data: { text: string; img?: string } = {
    text: text,
  };

  if (images) {
    const base64imge = images.replace(/^data:image\/.*;base64,/, "");
    if (base64imge) {
      data.img = base64imge;
    }
  }

  window?.appPrivy?.setMessage({
    data: data,
    function: "setAppShare",
  });
};

/**
 * 调用 App 发送合约交易
 * @param params 交易参数 { body: { from, to, data }, chainId }
 */
export const sendAppTransaction = async (params: {
  body: {
    from: string;
    to: string;
    data: string;
    nonce?: number;
  };
  chainId?: number;
}) => {
  const result = await window?.appPrivy?.sendMessage?.({
    function: "sendAppTransaction",
    data: params,
  });
  return result;
};
