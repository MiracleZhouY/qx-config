// 得物去广告 - 我的页面 / 消息中心精简 (Quantumult X script-response-body)
// 等价于 Kelee 模块里 QX 不支持的 http-response-jq 三条规则
const url = $request.url;
let body = $response.body;
try {
  const obj = JSON.parse(body);
  if (/\/api\/v1\/app\/biz-aggregate\/me\/user-index\?/.test(url)) {
    // 我的页面:钱包只留优惠券/津贴/礼品卡/余额,去掉商家与优惠券模块
    if (obj.data && Array.isArray(obj.data.modules)) {
      obj.data.modules = obj.data.modules.map(m => {
        if (m.key === "wallet" && m.data && Array.isArray(m.data.menus)) {
          m.data.menus = m.data.menus.filter(x => ["coupon", "allowance", "gift", "balance"].includes(x.key));
        }
        return m;
      }).filter(m => m.key !== "merchant" && m.key !== "discountCoupon");
    }
  } else if (/\/api\/v1\/app\/account\/wallet\/page\/entrance\?/.test(url)) {
    // 钱包页:只留资产模块
    if (obj.data) {
      if (Array.isArray(obj.data.groupInfoDTOS)) {
        obj.data.groupInfoDTOS = obj.data.groupInfoDTOS.map(g => {
          g.moduleInfoDTO = { assetModule: g.moduleInfoDTO ? g.moduleInfoDTO.assetModule : undefined };
          return g;
        });
      }
      if (Array.isArray(obj.data.moduleNames)) obj.data.moduleNames = obj.data.moduleNames.filter(n => n === "assetModule");
      if (Array.isArray(obj.data.groupNames)) obj.data.groupNames = obj.data.groupNames.filter(n => ["MAIN", "ASYNC_COMMON", "ASYNC_GOODS_FEEDS"].includes(n));
    }
  } else if (/\/identify-discovery\/v1\/discovery\/index\?/.test(url)) {
    // 发现页:只留消息中心
    if (obj.data && Array.isArray(obj.data.groups)) {
      obj.data.groups = obj.data.groups.map(g => {
        if (Array.isArray(g.items)) g.items = g.items.filter(i => i.title === "消息中心");
        return g;
      });
    }
  }
  body = JSON.stringify(obj);
} catch (e) {}
$done({ body });
