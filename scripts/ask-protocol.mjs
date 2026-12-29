import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WRITE_NAME = /write|delete|strreplace|apply[_-]?patch|editnotebook|search_replace|edit_file|^edit$|^patch$/i;
const MUTATING_SHELL =
  /(^|&&|\|\||[;&|])\s*(rm|mv|tee|chmod|chown|dd|truncate|mkdir|rmdir|touch|cp|install|ln|unlink)\b|(?:^|[^&0-9])>>?\s*\S|git\s+(commit|push|reset|checkout|clean|add|merge|rebase|switch)|sed\s+-[^\n]*\bi\b/i;

export const STANDARD_AGENT_ORDER = ["cursor", "zcode", "dsh", "hermes"];

export const AGENT_LABELS = {
  cursor: "本机 Cursor",
  zcode: "ZCode",
  dsh: "DSH",
  hermes: "Hermes Agent",
  command: "自定义命令",
};

/** 模型额度、限流、余额不足的常见报错（Cursor、ZCode、DSH、Hermes）。 */
export const QUOTA_PATTERN =
  /(rate[- ]?limit|\b429\b|quota|usage[- ]?limit|insufficient[- ]*(?:quota|balance|credits?|funds)|credits?[- ]*(?:exhausted|depleted|insufficient)|balance[- ]*(?:exhausted|depleted|insufficient)|ACCOUNT_QUOTA|exceed(?:ed|s)?.*(?:quota|limit)|Monthly additional usage limit reached|ActionRequiredError|out of funds|payment required|额度|余额不足|配额|用量上限|超出限额|已用尽|欠费|限流)/i;

export function isQuotaFailure(text, stderr = "", code = 0) {
  if (Number(code) === 75) return true;
  const message = String(text || "");
  const detail = String(stderr || "");
  return QUOTA_PATTERN.test(message) || QUOTA_PATTERN.test(detail);
}

export function usableAskSession(value) {
  if (typeof value !== "string") return "";
  const id = value.trim();
  if (!/^[\w.][\w.-]{0,199}$/.test(id)) return "";
  return id;
}

/** 不同 Agent 的会话 ID 格式不通用，只有格式对得上才带恢复参数。 */
export function agentCanResume(agentKind, sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return false;
  if (agentKind === "cursor") return /^[0-9a-fA-F-]{36}$/.test(id);
  if (agentKind === "zcode") return /^sess_/.test(id);
  if (agentKind === "dsh") return /^session-/.test(id);
  if (agentKind === "hermes") return /^local-/.test(id) || /^\d{8}_\d{6}/.test(id);
  return true;
}

/** 问答候选 Agent：先按项目保存的顺序，缺的按 Cursor、ZCode、DSH、Hermes 补齐。 */
export function askAgentCandidates(agents) {
  const list = Array.isArray(agents) ? agents : [];
  const picked = [];
  for (const item of list) {
    const kind = String(item?.kind || "");
    if (!STANDARD_AGENT_ORDER.includes(kind) || picked.some((entry) => entry.kind === kind)) continue;
    picked.push({ kind, command: "", name: AGENT_LABELS[kind] });
  }
  for (const kind of STANDARD_AGENT_ORDER) {
    if (!picked.some((entry) => entry.kind === kind)) picked.push({ kind, command: "", name: AGENT_LABELS[kind] });
  }
  return picked;
}

const ASK_CUT = /在哪里|在哪|是什么|怎么|如何|有没有|是否|请问|能不能|可以吗|为什么|什么原因/;
const ASK_SPLIT = /[啊呢吧吗呀？?！!。，,、\s的里并后和与或把被让给从到]+/;
const ASK_EDGE = /^(请|帮我|希望|目前|现在|这个|那个|一个|我们|你们|他们)+|(生成|之后|之前|里面|当中|相关|问题|优化|修改|显示|无法|不能|没有|一下)+$/g;
const DEFECT = /停了|中止|没有反应|没反应|无反应|闪退|白屏|丢失|不可用|无效|报错|无法|(?<!能)不能|不对|出错|失败|不显示|显示不全|错误|异常|冲突|卡顿|空白|空壳|算错|混乱|打不开|点了.{0,8}没/;
const VAGUE_PLACE = /^(页面|菜单|按钮|界面|功能|系统|登录|登陆|设置|问题|状态|动作|搜索|项目|密码|报告|中心|管理|字段)$/;
const GENERIC_LABEL = /^(中文|选择|创建|描述|内容|报障|标题|财务|商品|物流|客户|语言|确定|取消|保存|删除|编辑|返回|关闭|提交|新增|添加|修改|查看|详情|全部|更多|其他|提示|成功|失败|加载|暂无|当前|已经|可以|没有|确认|实际|系统)$/;
const LOGIN_HEAD = /^(退出|显示|选择|点击|直接|确认|修改|处理|修复|查询|移除|升级|进入|使用|打开|返回|关闭|取消|删除|新增|添加|所有|全部|其他|没有|一个|这个|那个)$/;
const FEATURE_WORD =
  "管理|开单|中心|清单|服务|入库|盘点|物流|看板|打卡|流水|培训|工资|资讯|拓扑|检索|告警|资产|手册|审批|调货|调拨|鉴定|赠品|收支|结算|罗盘|监控|驾驶|舱|仓|报告|台账|菜单|采购|录音|纪要|架构|找货|估价|上架|寄卖|登录|登陆|后台|设置|关联|登记|周报|审计|申请|移库|草稿|密码|汇率|通知|收款|催收|邮件|发布|接单";
const SCREENISH = new RegExp(FEATURE_WORD);

export function isFeatureMapPrompt(prompt) {
  const text = String(prompt || "");
  return text.includes("列出功能模块和用户入口");
}

export function questionFromPrompt(prompt) {
  const matches = [...String(prompt || "").matchAll(/(?:^|\n)<question>\n([\s\S]*?)\n<\/question>/g)];
  return matches.length ? matches[matches.length - 1][1].trim() : "";
}

function sectionUntil(text, from, markers) {
  const ends = markers.map((marker) => text.indexOf(marker, from)).filter((index) => index >= 0);
  const end = ends.length ? Math.min(...ends) : from + 8000;
  return text.slice(from, end).trim();
}

export function documentsFromPrompt(prompt) {
  const text = String(prompt || "");
  const label = "项目上传的文档摘录：";
  const start = text.indexOf(label);
  if (start < 0) return "";
  return sectionUntil(text, start + label.length, [
    "\n功能地图在这个项目",
    "\n用户已经写在报障",
    "\n用户的问题在",
  ]);
}

export function featureMapFromPrompt(prompt) {
  const text = String(prompt || "");
  const label = "地图如下：\n";
  const start = text.indexOf(label);
  if (start < 0) return "";
  return sectionUntil(text, start + label.length, [
    "\n代码图谱在这个项目",
    "\n用户已经写在报障",
    "\n用户的问题在",
  ]);
}

export function asksCodePlace(question) {
  return /哪个文件|哪些文件|什么文件|哪个函数|谁调用|调用关系|实现在哪|代码在哪|定义在哪/.test(String(question || ""));
}

function placesIn(text) {
  const found = [];
  for (const match of String(text || "").matchAll(/界面|页面|板块|模块/g)) {
    const before = String(text || "").slice(Math.max(0, match.index - 10), match.index);
    const raw = before.match(/([\u4e00-\u9fff]{2,8})$/)?.[1] || "";
    const name = raw.replace(/^(但是|然后|之后|现在|这个|那个|在|的|了|并|和|与|把|将|从|到|却|还|已|经|中)+/, "");
    if (name.length >= 2 && name.length <= 8 && !found.includes(name)) found.push(name);
  }
  return found;
}

const FEATURE_AT = new RegExp(FEATURE_WORD, "g");

function featureWindows(text) {
  const found = [];
  const push = (slice) => {
    if (slice.length < 2 || slice.length > 8 || slice.includes("的") || !SCREENISH.test(slice) || found.includes(slice)) return;
    found.push(slice);
  };
  for (const run of String(text || "").match(/[\u4e00-\u9fff]{2,}/g) || []) {
    FEATURE_AT.lastIndex = 0;
    for (const match of run.matchAll(FEATURE_AT)) {
      const word = match[0];
      const start = match.index;
      push(word);
      if (start >= 2 && !/^[次一个下上前后这那]/.test(run.slice(start - 2, start))) push(run.slice(start - 2, start) + word);
      const rest = run.slice(start + word.length);
      const one = rest.slice(0, 1);
      const two = rest.slice(0, 2);
      if (/^[\u4e00-\u9fff]$/.test(one) && !/^[在哪里吗呢啊吧的了还是]$/.test(one)) push(word + one);
      if (/^[\u4e00-\u9fff]{2}$/.test(two) && SCREENISH.test(two)) {
        push(word + two);
        if (start >= 2) push(run.slice(start - 2, start) + word + two);
      }
    }
  }
  return found.filter((slice) => !found.some((other) => other.length > slice.length && other.includes(slice)));
}

function quotedAskTerms(question) {
  return [...String(question || "").matchAll(/[「“"]([^」”"]{2,16})[」”"]/g)].map((match) => match[1].trim());
}

export function asksExistence(question) {
  const text = String(question || "");
  if (looksLikeDefect(text) || asksCapability(text)) return false;
  return /有没有|是否有|有无|支不支持|能不能选|有[\u4e00-\u9fffA-Za-z0-9]{2,24}吗/.test(text);
}

export function asksLooseExistence(question) {
  const text = String(question || "");
  if (!asksExistence(text)) return false;
  return !/有没有|是否有|有无|支不支持|能不能选/.test(text);
}

export function existenceFocus(question) {
  const text = String(question || "");
  const quoted = quotedAskTerms(text);
  if (quoted.length) return quoted[quoted.length - 1];
  const withSuffix = text.match(
    /(?:有没有|是否有|有无)\s*[「“"]?([\u4e00-\u9fffA-Za-z0-9]{2,16}?)的(?:功能|选项|入口|按钮|能力|开关|设置)/,
  );
  if (withSuffix?.[1]) return withSuffix[1].replace(/(吗|呢|啊|呀)$/, "").trim();
  const match = text.match(/(?:有没有|是否有|有无)\s*[「“"]?([\u4e00-\u9fffA-Za-z0-9]{2,16})/);
  return String(match?.[1] || "")
    .replace(/(吗|呢|啊|呀|的功能|的选项|的入口|的按钮)$/, "")
    .trim()
    .slice(0, 8);
}

export function existenceFocusNames(question) {
  const names = [];
  const push = (name) => {
    const clean = String(name || "").trim();
    if (clean.length < 2 || clean.length > 16 || names.includes(clean) || VAGUE_PLACE.test(clean) || GENERIC_LABEL.test(clean)) {
      return;
    }
    names.push(clean);
  };
  for (const name of quotedAskTerms(question)) push(name);
  push(existenceFocus(question));
  return names;
}

export function clearExistenceAnswer(answer) {
  const text = String(answer || "");
  if (/现在可以这样做：/.test(text) && /判断：已经有了\s*$/m.test(text)) return true;
  if (/现在没有。这是新功能/.test(text) && /判断：建议报障\s*$/m.test(text)) return true;
  return false;
}

export function askSearchTerms(question) {
  const text = String(question || "");
  const head = text.split(ASK_CUT)[0];
  const terms = [];
  const push = (term) => {
    const clean = String(term || "").replace(ASK_EDGE, "");
    if (clean.length < 2 || clean.length > 8 || terms.includes(clean)) return;
    terms.push(clean);
  };
  push(capabilityFocus(text));
  for (const name of existenceFocusNames(text)) push(name);
  for (const name of quotedAskTerms(text)) push(name);
  for (const name of placesIn(question)) push(name);
  for (const name of featureWindows(question)) push(name);
  for (const match of text.matchAll(/扫码[\u4e00-\u9fff]{1,4}/g)) {
    push(match[0].replace(/的[\u4e00-\u9fff]*$/, ""));
  }
  for (const piece of head.split(ASK_SPLIT)) {
    for (const chunk of piece.match(/[\u4e00-\u9fff]{2,8}/g) || []) push(chunk);
  }
  for (const word of text.match(/[A-Za-z][A-Za-z0-9_./-]{1,24}/g) || []) {
    if (!terms.includes(word)) terms.push(word);
  }
  return terms.slice(0, 8);
}

function newFeatureAnswer(question, place) {
  const where = place ? `在${place}` : "哪个页面";
  const wroteConfirmation = /已经和产品经理[\s\S]{0,12}确认|已经和\s*Marshal\s*确认|已经沟通确认/.test(question);
  const confirmation = wroteConfirmation ? "正文里写已经和产品经理确认，也不会直接做。" : "";
  return `现在没有。这是新功能。提交后会到待产品经理确认，要产品经理在系统里点「可以做」或「不做」。${confirmation}请写清：${where}希望怎样。`;
}

export function looksLikeDefect(question) {
  return DEFECT.test(String(question || ""));
}

export function asksCapability(question) {
  return /能做到吗|能不能做|做得到吗|实现了吗|有没有实现|做了吗|做好了吗|完成了吗|现在系统|目前系统|系统里面|系统里是怎么|怎么使用|代码里现在|是否能|(?<![不])可以[\u4e00-\u9fffA-Za-z0-9]{1,16}吗|(?<![不])能够[\u4e00-\u9fffA-Za-z0-9]{1,16}吗/.test(
    String(question || ""),
  );
}

export function asksBehaviorConfirm(question) {
  const text = String(question || "");
  if (looksLikeDefect(text)) return false;
  return /是不是|会不会|是否会|会成功吗|会失败吗|能不能成功|可不可以|行不行|怎么样才算|怎么才算|什么叫|是什么意思/.test(text);
}

/** 「这个功能是干什么的」「现在是怎么处理的」——要说明用途或现在的做法，不是报障草稿。 */
export function asksExplanation(question) {
  const text = String(question || "");
  if (looksLikeDefect(text)) return false;
  if (asksCapability(text) || asksExistence(text) || asksBehaviorConfirm(text)) return false;
  return /是干什么的|是干嘛的|干什么用|做什么用|用来做什么|有什么用|作用是什么|用途是什么|功能是什么|是什么功能|这个功能是|那是什么|怎么处理|如何处理|怎么运作|如何运作|怎么流转|处理流程|业务流程|现在是怎么|目前是怎么|是怎么[\u4e00-\u9fff]{1,12}的/.test(
    text,
  );
}

function asksForNewCapability(question) {
  const text = String(question || "");
  // 「可以自己编辑吗」is a capability check, not a request for a new feature.
  if (asksCapability(text)) return /增加|新增|加一个|新功能|功能扩展|应做|应该有|希望能|希望增加|希望有|希望在|需要让|要让|添加/.test(text);
  return /增加|新增|加一个|新功能|功能扩展|应做|应该有|希望能|希望增加|希望有|希望在|能否|可以吗/.test(text);
}

export function capabilityFocus(question) {
  const text = String(question || "");
  const quoted = quotedAskTerms(text);
  if (quoted.length) return quoted[quoted.length - 1];
  // 「采购渠道可以自己编辑吗」→ 采购渠道
  const before = text.match(/([\u4e00-\u9fffA-Za-z0-9]{2,12})(?:可以|能够)(?:自己|随便|直接)?([\u4e00-\u9fffA-Za-z0-9]{1,8})吗/);
  if (before?.[1] && !before[1].endsWith("不")) {
    const field = before[1].replace(/^(开|在|从|把|将|对)/, "").replace(/(里面|里边|中|上|里)$/, "");
    if (field.length >= 2 && field.length <= 12 && !GENERIC_LABEL.test(field) && !VAGUE_PLACE.test(field)) return field;
  }
  const match = text.match(/(?<![不])可以([\u4e00-\u9fffA-Za-z0-9]{1,12})吗/);
  return String(match?.[1] || "")
    .replace(/^(自己|随便|直接)/, "")
    .trim()
    .slice(0, 12);
}

function capabilityAnswerFromHits(question, hits) {
  const focus = capabilityFocus(question);
  if (!focus) return "";
  const text = String(question || "");
  const opened = text.match(/开?([\u4e00-\u9fff]{2,8}?)(?:单|里面|里边|里|中)/);
  const openedPlace = opened?.[1] ? `${opened[1].replace(/^开/, "")}`.replace(/(单)$/, "") : "";
  const places = featureWindows(question)
    .map((name) => name.replace(/^开/, "").replace(/(单|里面|里边|里)$/, ""))
    .filter((name) => name.length >= 4 && SCREENISH.test(name) && name !== focus);
  const place =
    [openedPlace, ...places].filter((name) => name.length >= 2 && name !== focus).sort((a, b) => b.length - a.length)[0] ||
    "";
  const codeHits = (hits || []).filter(
    (hit) => String(hit?.line || "").includes(focus) && /\.(tsx|ts|jsx|js|vue)$/i.test(String(hit?.path || "")),
  );
  if (!codeHits.length) return "";
  const pool = codeHits.map((hit) => String(hit.line || "")).join("\n");
  const shown =
    /FormRow|label|tr\(|placeholder|Chip|Select|Picker|TextInput|onChangeText|onChange\b/.test(pool) ||
    codeHits.some((hit) => /FormRow|Chip|TextInput|label/.test(String(hit.line || "")));
  if (!shown) return "";
  const typed = /TextInput|textarea|onChangeText/.test(pool);
  const where = place ? `在「${place}」` : "在对应页面";
  const how = typed
    ? `${where}可以填写或修改「${focus}」。`
    : `${where}可以点选「${focus}」（按本店已配置的选项），不是在单据里自由改字。`;
  return ["现在可以这样做：", how, "判断：已经有了"].join("\n");
}

function whereAnswerIsConcrete(answer) {
  const text = String(answer || "");
  if (/\/[a-z][\w./-]*/i.test(text)) return true;
  if (/→/.test(text)) return true;
  if (/页最下面|页下面|「[^」]{1,12}」页/.test(text)) return true;
  return false;
}

const ENTRY_WHERE =
  /在哪里|在哪|在哪儿|哪儿|在哪个(?:页面|菜单|模块|入口|地方)|在什么地方|什么位置|怎么找|入口在哪|菜单在哪|页面在哪|手册在哪/;
const ENTRY_SEMANTIC =
  /怎么(?!找)|如何|为什么|吗|是否|能不能|可不可以|能够[\s\S]{0,12}吗|可以[\s\S]{0,12}吗|有没有|有无|是不是|会不会|会成功吗|会失败吗|失败|报错|异常|错误|无反应|没反应|打不开|坏了|无法|不能|应该[\s\S]{0,40}(?:却|但是|但)|哪个文件|哪些文件|什么文件|哪个函数|谁调用|调用关系|实现在哪|代码在哪|定义在哪|对照代码|对应代码|作用|用途|什么意思|是什么意思|干什么|干嘛|叫什么|导出|导入|打印|编辑|修改|删除|新增|创建|提交|保存|上传|下载|同步|审批|处理|计算|发送|收款|支付|操作|使用|填写|看到|查看|显示|明细|记录|列表|详情/;

/** 只认纯菜单/手册入口位置查询，不带任何代码语义。 */
export function asksMenuEntry(question) {
  const text = String(question || "").trim();
  if (!text) return false;
  if (asksCodePlace(text) || looksLikeDefect(text) || asksCapability(text)) return false;
  if (asksBehaviorConfirm(text) || asksExplanation(text) || asksExistence(text)) return false;
  if (ENTRY_SEMANTIC.test(text)) return false;
  return ENTRY_WHERE.test(text);
}

export function clearEntryAnswer(answer) {
  const text = String(answer || "").trim();
  if (!text) return false;
  if (!/^现在可以这样做：/m.test(text) && !/^功能地图在这个项目的「产品」页/m.test(text) && !/^代码图谱在这个项目的「产品」页/m.test(text)) {
    return false;
  }
  if (!/判断：已经有了\s*$/m.test(text)) return false;
  if (/判断：没有把握|判断：建议报障|现在没有|这需要报障|这是现有功能坏了/.test(text)) return false;
  return whereAnswerIsConcrete(text);
}

export function chooseAskPath({ question, imageCount = 0, tableAnswer = "" }) {
  const text = String(question || "");
  if (Number(imageCount) > 0) return "deep";
  if (!asksMenuEntry(text)) return "deep";
  return clearEntryAnswer(tableAnswer) ? "table" : "deep";
}

const ASK_PROMPT_LEAK_LINE =
  /^(?:你是这个项目的只读助手|只读当前工作区里的代码与文档|用户的问题在下面单独的问题栏里|最后单独一行，只能是这|用户已经写在报障里的文字|报障前的项目问答|下面标签里是报障人提交的标题和正文)/;

export function rejectPromptEcho(answer) {
  let text = String(answer || "");
  if (!text.trim()) return "";
  if (/你是这个项目的只读助手/.test(text) && /不能修改文件/.test(text)) return "";
  text = text.replace(/<\/?question>/gi, "");
  text = text
    .split(/\r?\n/)
    .filter((line) => !ASK_PROMPT_LEAK_LINE.test(line.trim()))
    .join("\n");
  const priorDump = text.match(/\n问[：:][^\n]*\n答[：:][\s\S]*$/);
  if (priorDump && priorDump.index != null && priorDump.index > 0) {
    const head = text.slice(0, priorDump.index).trim();
    if (/判断[：:]\s*(已经决定不做|已经有了|建议报障|没有把握)\s*$/m.test(head)) {
      text = head;
    }
  }
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export function askReplyGuide() {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../.cursor/skills/ask-before-report/SKILL.md");
  try {
    return fs.readFileSync(file, "utf8").replace(/^---[\s\S]*?---\s*/, "").trim();
  } catch {
    return "";
  }
}

export function appendDeepBrief({ prompt, tableAnswer, imagePaths, imagesOmitted, graphNote }) {
  const question = questionFromPrompt(prompt);
  const lines = [
    String(prompt || "").trimEnd(),
    "",
    "这次只读当前工作区里的代码。只理解问题、查询现有代码、回答问题；不要改文件，不要提交。",
    "问答直接读当前项目目录里现在的代码，不要说成默认分支镜像，也不要另拷一份仓库。",
    "先理解问题，直接读相关代码，先看附上的图片，尽快给出准确、简洁的回答。按下面的确认规则作答。查表结果只供对照，以当前代码和图片为准。",
    "不要把查代码、读技能、对照仓库的过程写进回答。第一句直接回答用户问的那件事。",
    "最后单独一行必须是判断。仓库路径写在判断行之前作为依据。判断是已经有了时，写清现在情况和为什么不必报障。",
  ];
  if (asksExistence(question)) {
    const focus = existenceFocus(question);
    lines.push(
      "这是在问某个功能或选项有没有。先正面回答有还是没有。",
      focus ? `重点核对：${focus}` : "重点核对用户问的那个功能或选项。",
      "有就写「现在可以这样做：」并说明入口；没有就写「现在没有。这是新功能。」不要改成「这需要报障。请写清做了什么」。",
      "只对上上级菜单、还没对上问的那一项时，判断：没有把握，不要建议报障。",
    );
  }
  if (asksBehaviorConfirm(question)) {
    lines.push(
      "这是在问现在系统会怎样，不是在写报障草稿。先正面回答会不会、能不能，或写清现在的做法。",
      "「是不是」「会不会」「怎么样才算」也算这类。查到规则就直接告诉他；查不到再判断：没有把握。不要用「这需要报障」开头，不要只生成报障标题和描述。",
    );
  }
  if (asksExplanation(question)) {
    lines.push(
      "这是在问某个功能、菜单或配置「是干什么的」「有什么用」「现在是怎么处理的」，不是在报障。",
      "先对照代码说明它现在做什么、怎么处理、谁在什么场景用；能对上入口就写入口。不要写「这需要报障」，不要生成报障标题、描述、优先级、附件。",
      "对照到用途或现在的做法后判断：已经有了。还没对照清楚时判断：没有把握，并追问对方关心的具体操作。",
    );
  }
  if (looksLikeDefect(question)) {
    lines.push(
      "这是在说现有功能坏了：打不开、报错，或结果和现在的做法不一致。",
      "先写「这是现有功能坏了。」写清现在的菜单或页面、应该怎样，再写这次实际怎样。",
      "旁边有菜单，不能把故障说成已经有了。不要用「这需要报障」开头。",
    );
  }
  if (asksCapability(question)) {
    lines.push(
      "这是在问现在系统能不能做、实现了没有。先正面回答实现了还是没有。",
      "第一段必须先说明这个能力现在实现了还是没有。「可以…吗」「能够…吗」「是否能」「自己编辑吗」「目前系统」「…做了吗」「功能做了吗」也算能力问法。",
      "只看到菜单或页面，不等于对方问的操作已经能做。",
      "实现了就写代码里现在怎么判断、谁能操作、界面上怎么用。判断：已经有了。不要写报障标题和描述。",
      "没有实现就先写「现在没有。这是新功能。」并写清现在最接近的做法，然后再写报障建议。",
      "现有功能坏了就先写现在的做法，再写报障建议。还没对照到操作本身时，判断：没有把握。",
      "不要用「这需要报障」开头。说明现状之前不要写填单建议，也不要先判断建议报障。",
    );
  }
  if (asksForNewCapability(question) && !asksCapability(question) && !asksExistence(question) && !looksLikeDefect(question)) {
    lines.push(
      "这是在要一个现在没有的能力。先写「现在没有。这是新功能。」不要用「这需要报障」开头。",
    );
  }
  const guide = askReplyGuide();
  if (guide && !String(prompt || "").includes("# 报障前确认")) lines.push("", guide);
  const table = String(tableAnswer || "").trim();
  if (table) lines.push("", "查表先找到这些，只供对照，以代码和图片为准：", table);
  const paths = (imagePaths || []).map((item) => String(item || "").trim()).filter(Boolean);
  if (paths.length) lines.push("", "图片在项目外的问答临时目录，请打开这些文件看画面：", ...paths);
  if (imagesOmitted) lines.push("还有图片没能带上。");
  const graph = String(graphNote || "").trim();
  if (graph) lines.push("", "代码图谱查到这些，先读这些文件：", graph);
  return lines.join("\n");
}

const BLOCKED_FLOW = /崩溃|闪退|白屏|无法登录|登不进|进不去|无法进入|数据丢失|丢数据|算错|不可用|无法显示|没有数据|不显示|打不开/;
const VISUAL_ISSUE = /优化|出格|错位|混乱|很乱|文案|掺杂|混杂|显示不全|样式|颜色|对齐|体验|布局|字号|UI/;

function placeFromAdvice(prose) {
  const text = String(prose || "");
  const told = text.match(/在([^，。\n「」]{2,16}?)做了什么/);
  if (told && told[1] !== "哪个页面") return told[1].trim();
  const hope = text.match(/在([^，。\n「」]{2,16}?)希望怎样/);
  if (hope && hope[1] !== "哪个页面") return hope[1].trim();
  const said = text.match(/你说的是「([^」]{2,16})」/);
  if (said) return said[1].trim();
  return "";
}

function filingPriority({ question, prose, judgment }) {
  if (judgment === "没有把握") return "P2（信息还不够，先按功能异常，补全后可以改）";
  if (/现在没有。这是新功能/.test(prose)) return "P3（现在没有的能力，不挡现有使用）";
  const text = `${question}\n${prose}`;
  if (BLOCKED_FLOW.test(text)) return "P1（现有功能走不通或结果不对）";
  if (VISUAL_ISSUE.test(text) && !/无反应|没反应|报错|失败/.test(text)) return "P3（不挡使用，偏界面或文案）";
  return "P2（功能能进，但结果和现在的做法不一致）";
}

function filingAttachment({ place, priority, isNew, unsure }) {
  if (unsure) return "建议补一张出问题那一屏的截图，圈出实际结果。还不知道是哪一页，页面名等你补，不要编。";
  if (isNew) {
    return place
      ? `建议贴「${place}」现在的样子，标出希望加在哪里。没有这张图也可以先提交。`
      : "不需要。现在没有对应画面，写清希望怎样即可。";
  }
  if (!place) return "建议补一张出问题那一屏的截图，圈出报错、空白或和期望不符的地方。";
  if (priority.startsWith("P3")) return `建议贴「${place}」当前画面，把不对的地方圈出来。`;
  if (priority.startsWith("P1")) return `建议贴「${place}」的结果画面，圈出报错、空白或错误结果。`;
  return `建议贴「${place}」里和期望不符的那一屏，把差异圈出来。`;
}

function filingTitle(question) {
  const line = String(question || "").trim().split(/[\n。！？!?]/)[0]?.trim() || "待补充现象";
  return Array.from(line).slice(0, 40).join("");
}

function filingDescription({ question, place, isNew, unsure }) {
  const fact = String(question || "").trim().replace(/\s+/g, " ");
  const env = place || "（提交前补上页面或菜单）";
  const step = place ? `1. 打开${place}` : "1. （提交前补上：在哪个页面、点了什么）";
  if (unsure) {
    return ["## 环境", env, "", "## 复现步骤", step, "", "## 期望", "（提交前补上应该看到什么）", "", "## 实际", fact || "（提交前补上实际看到什么）"].join("\n");
  }
  if (isNew) {
    return ["## 环境", env, "", "## 复现步骤", step, "", "## 期望", fact, "", "## 实际", "现在没有这个能力。"].join("\n");
  }
  return [
    "## 环境",
    env,
    "",
    "## 复现步骤",
    step,
    "2. 按你遇到问题时的操作再做一遍",
    "",
    "## 期望",
    "（提交前补上应该看到什么）",
    "",
    "## 实际",
    fact,
  ].join("\n");
}

function hasStatusFirst(prose) {
  const text = stripJudgmentAndFiling(prose);
  if (!text) return false;
  if (/^现在没有。这是新功能/.test(text)) return true;
  if (/^现在可以这样做：/.test(text)) return true;
  if (/^这是现有功能坏了/.test(text)) return true;
  if (/代码里现在|谁能操作|界面上怎么用|现在的做法/.test(text)) return true;
  return false;
}

function statusCheckKind(question) {
  if (asksCapability(question)) return "capability";
  if (asksExistence(question)) return "existence";
  if (asksBehaviorConfirm(question)) return "behavior";
  if (asksExplanation(question)) return "explanation";
  if (asksForNewCapability(question) && !looksLikeDefect(question)) return "new";
  return "";
}

function stripJudgmentAndFiling(prose) {
  const kept = [];
  for (const line of String(prose || "").split(/\r?\n/)) {
    const text = line.trim();
    if (/^判断[:：]/.test(text)) break;
    if (/^标题[:：]/.test(text)) break;
    if (/^描述[:：]/.test(text)) break;
    if (/^优先级[:：]/.test(text)) break;
    if (/^附件[:：]/.test(text)) break;
    if (/^这需要报障/.test(text)) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

function unsureStatusRewrite(question, prose) {
  const clean = stripJudgmentAndFiling(prose);
  const place = placeFromAdvice(clean) || placeFromAdvice(prose);
  const seen = String(clean || "").match(/应用里能看到「[^」]+」[。.]?/);
  const kind = statusCheckKind(question);
  const tip =
    kind === "existence"
      ? "这一问是在核对现在有没有这项。还没对照到代码里的做法，不能直接报障。"
      : kind === "behavior"
        ? "这一问是在核对现在会怎样。还没对照到代码里的做法，不能直接报障。"
        : kind === "explanation"
          ? "这一问是在问这个功能做什么用、现在怎么处理。还没对照到代码里的说明，不能当成故障去填报障。"
          : "这一问是在核对现在能不能做。还没对照到代码里的做法，不能直接报障。";
  const opener =
    seen?.[0] ||
    (place ? `应用里能看到「${place}」。` : "") ||
    (/^现在可以这样做：|^现在没有。这是新功能|^这是现有功能坏了|^还确认不了/.test(clean)
      ? clean.split("\n")[0]
      : "");
  return [opener, tip, "判断：没有把握"].filter(Boolean).join("\n");
}

function rewritePrematureFiling(question, answer) {
  const text = String(answer || "").trim();
  if (!text || !/^这需要报障/.test(text)) return text;
  const kind = statusCheckKind(question);
  if (!kind) return text;
  const rest = text.replace(/^这需要报障[^\n]*\n?/, "").trim();
  if (kind === "new") {
    const place = placeFromAdvice(text);
    return `${newFeatureAnswer(question, place)}\n判断：建议报障`;
  }
  if (hasStatusFirst(rest)) return rest;
  return unsureStatusRewrite(question, rest || text);
}

function rewriteDefectOpening(question, answer) {
  const text = String(answer || "").trim();
  if (!/^这需要报障/.test(text)) return answer;
  if (statusCheckKind(question)) return text;
  if (looksLikeDefect(question)) return text.replace(/^这需要报障/, "这是现有功能坏了");
  const rest = text.replace(/^这需要报障[^\n]*\n?/, "").trim();
  if (hasStatusFirst(rest)) return rest;
  return unsureStatusRewrite(question, rest || text);
}

function rewriteMisfiledExplanation(question, answer) {
  const text = String(answer || "").trim();
  if (!asksExplanation(question)) return text;
  if (!/这需要报障|这是现有功能坏了|标题[:：]|判断：建议报障/.test(text)) return text;
  return unsureStatusRewrite(question, text);
}

const JUDGMENT_LINE = /^判断[:：]\s*(已经决定不做|已经有了|建议报障|没有把握)\s*$/;

function extractJudgment(answer) {
  const kept = [];
  let judgment = "";
  for (const line of String(answer || "").split(/\r?\n/)) {
    const match = line.trim().match(JUDGMENT_LINE);
    if (match) {
      judgment = match[1];
      continue;
    }
    kept.push(line);
  }
  return { judgment, body: kept.join("\n").trim() };
}

function stripFilingBlock(body) {
  const kept = [];
  for (const line of String(body || "").split(/\r?\n/)) {
    const text = line.trim();
    if (/^标题[:：]/.test(text) || /^描述[:：]/.test(text) || /^优先级[:：]/.test(text) || /^附件[:：]/.test(text)) break;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

const PROCESS_LEAD =
  /^(先对照|先查|先按|先读|先核对|我先|接下来|接着核对|我会先|我会只读|用户在问|这个问题是在问|用户明确要求|测试和手册都提到|问题只有|工作区里还没)/;
const PROCESSISH = /只读|工作区|对照|核对|扫到|确认现在|查代码|读技能|当前仓库|当前项目|按实际/;
const CONCLUSION_AT =
  /现在没有。这是新功能。|这是现有功能坏了。|还确认不了|现在还看不出|现在可以这样做：|(?:(?<=^)|(?<=[。！？\n]))能。|\*\*/;

function stripProcessLead(body) {
  const text = String(body || "").trim();
  if (!text) return text;
  const parts = text.split(/(?<=[。！？\n])/);
  let index = 0;
  while (index < parts.length) {
    const piece = parts[index].trim();
    if (!piece) {
      index += 1;
      continue;
    }
    if (
      PROCESS_LEAD.test(piece) ||
      /对照当前工作区|读当前仓库|按报障前问答|我先核对|还没扫到|接着核对|我会只读/.test(piece)
    ) {
      index += 1;
      continue;
    }
    break;
  }
  let rest = parts.slice(index).join("").trim() || text;
  const hit = CONCLUSION_AT.exec(rest);
  if (hit && hit.index > 0 && hit.index < 240) {
    const prefix = rest.slice(0, hit.index);
    if (PROCESSISH.test(prefix)) rest = rest.slice(hit.index).trim();
  }
  return rest || text;
}

function inferJudgment(question, body) {
  const text = String(body || "");
  if (/这件已经决定不做/.test(text)) return "已经决定不做";
  if (/现在没有。这是新功能/.test(text) || /^现在没有[。.]/m.test(text)) return "建议报障";
  if (/这是现有功能坏了/.test(text)) return "建议报障";
  if (/还确认不了|还没对照到|请补充：哪个页面|请补充这三项|信息不够|还对不上/.test(text)) return "没有把握";
  if (looksLikeDefect(question)) return "建议报障";
  if (text.replace(/\s+/g, "").length >= 16) return "已经有了";
  return "没有把握";
}

function reconcileJudgment(body, judgment) {
  const text = String(body || "");
  if (judgment !== "建议报障") return judgment;
  if (/现在没有。这是新功能/.test(text) || /这是现有功能坏了/.test(text)) return judgment;
  if (/信息不够|还对不上|还确认不了|请补充这三项|请补充：哪个页面|看不出是哪/.test(text)) return "没有把握";
  return judgment;
}

function withExistsClosing(body) {
  const text = String(body || "").trim();
  if (!text) return "现在已经能这样做。这项已经有了，不必为此报障。";
  if (/不必为此报障|不用为此报障|不必报障|不用报障/.test(text)) return text;
  return `${text}\n\n这项现在已经有了，不必为此报障。`;
}

function closeAskAnswer(question, answer) {
  const extracted = extractJudgment(answer);
  let body = stripProcessLead(extracted.body);
  const judgment = reconcileJudgment(body, extracted.judgment || inferJudgment(question, body));
  if (judgment === "已经有了" || judgment === "已经决定不做") {
    body = stripFilingBlock(body);
    if (judgment === "已经有了") body = withExistsClosing(body);
  }
  return `${body}\n判断：${judgment}`.trim();
}

export function withFilingAdvice(question, answer) {
  const rewritten = rewriteMisfiledExplanation(
    question,
    rewriteDefectOpening(question, rewritePrematureFiling(question, String(answer || "").trim())),
  );
  const text = closeAskAnswer(question, rewritten);
  if (!text || /^优先级[:：]/m.test(text)) return text;
  const lines = text.split(/\r?\n/);
  let judgment = "";
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const match = lines[i].trim().match(JUDGMENT_LINE);
    if (!match) continue;
    judgment = match[1];
    at = i;
    break;
  }
  if (judgment !== "建议报障" && judgment !== "没有把握") return text;
  const prose = lines.slice(0, at).join("\n").trim();
  const kind = statusCheckKind(question);
  if (judgment === "建议报障" && kind === "new" && !hasStatusFirst(prose)) {
    const place = placeFromAdvice(prose);
    return withFilingAdvice(question, `${newFeatureAnswer(question, place)}\n判断：建议报障`);
  }
  if (kind === "explanation") {
    if (judgment === "建议报障") {
      return withFilingAdvice(question, unsureStatusRewrite(question, prose));
    }
    // 用途说明：没有把握时也不要附报障草稿
    return text;
  }
  if (
    judgment === "建议报障" &&
    (kind === "capability" || kind === "existence" || kind === "behavior") &&
    !hasStatusFirst(prose)
  ) {
    return withFilingAdvice(question, unsureStatusRewrite(question, prose));
  }
  const place = placeFromAdvice(prose);
  const isNew = /现在没有。这是新功能/.test(prose);
  const unsure = judgment === "没有把握";
  const priority = filingPriority({ question, prose, judgment });
  const advice = [
    `标题：${filingTitle(question)}`,
    "描述：",
    filingDescription({ question, place, isNew, unsure }),
    `优先级：${priority}`,
    `附件：${filingAttachment({ place, priority, isNew, unsure })}`,
  ].join("\n");
  const tail = lines.slice(at).join("\n").trim();
  return [prose, advice, tail].filter(Boolean).join("\n\n");
}

export function fallbackAskAnswer(tableAnswer) {
  const note = "代码对照没有在时限内完成。";
  let base = String(tableAnswer || "").trim();
  if (!base) return `${note}\n判断：没有把握`;
  if (base.includes(note)) return base;
  if (/这需要报障/.test(base) && /判断：建议报障\s*$/m.test(base)) {
    base = base
      .replace(/^这需要报障[^\n]*/m, "还确认不了。对照代码没有完成，不能下结论。")
      .replace(/判断：建议报障\s*$/m, "判断：没有把握");
  }
  const lines = base.split("\n");
  const last = lines[lines.length - 1] || "";
  if (/^判断：/.test(last)) {
    lines.splice(lines.length - 1, 0, note);
    return lines.join("\n");
  }
  return `${base}\n${note}`;
}

/** 瞬时网络/模型不可用：应重试回调或回退快查，而不是把原文甩给提问人。 */
export function isTransientAskFailure(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (raw === "fetch failed" || raw === "回答超时") return true;
  // Cursor/Connect RPC 的瞬时传输错误，例如 "Error: RetriableError: [unavailable] HTTP 503"、
  // "RetriableError: [unavailable] PING timed out"、"RetriableError: Connection stalled"。
  if (/^(?:Error:\s*)?RetriableError:/im.test(raw)) return true;
  if (/^Error:\s*(?:RetriableError:\s*)?\[unavailable\]/im.test(raw)) return true;
  if (/\[unavailable\].*(ETIMEDOUT|timeout|stalled|HTTP\s+(?:502|503|504))/i.test(raw)) return true;
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|Headers Timeout|TimeoutError|UND_ERR_|network/i.test(raw);
}

export function explainAskFailure(text) {
  const raw = String(text || "").trim();
  if (!raw) return "这次没有得到回答。可以按原问题再问一次，或先写报障。";
  if (/回调地址无效|叫醒地址/.test(raw)) {
    return "叫醒地址回不来，代码机答完后这边没收到结果。请管理员核对回调地址，或按原问题再问一次。也可以先直接写报障。";
  }
  if (/回答超时|ETIMEDOUT|TimeoutError|Headers Timeout|PING timed out|timed out/i.test(raw)) {
    return "这次问答超时了。可以按原问题再问一次，或先直接写报障。";
  }
  if (raw === "fetch failed" || /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|\bnetwork\b/i.test(raw)) {
    return "代码机暂时连不上。可以按原问题再问一次，或先直接写报障。";
  }
  if (isTransientAskFailure(raw) || /代码机暂时不在/.test(raw)) {
    return "代码机或模型暂时不可用。可以按原问题再问一次，或先直接写报障。";
  }
  return raw;
}

export function phraseLabels(source) {
  const lines = [];
  const seen = new Set();
  const push = (name) => {
    const clean = String(name || "").trim();
    if (!clean || seen.has(clean) || VAGUE_PLACE.test(clean) || GENERIC_LABEL.test(clean)) return;
    if (!/^[\u4e00-\u9fff]{2,10}$/.test(clean) && clean !== "OCR") return;
    seen.add(clean);
    lines.push(`界面「${clean}」`);
  };
  const text = String(source || "");
  for (const match of text.matchAll(/\b[\w.]+\s*:\s*["']([\u4e00-\u9fff]{5,10})["']/g)) push(match[1]);
  for (const match of text.matchAll(/[（]([\u4e00-\u9fff]{2,4})[）]/g)) push(match[1]);
  for (const match of text.matchAll(/["']([\u4e00-\u9fff]{2,6})（[^"']{1,16}）["']/g)) push(match[1]);
  for (const match of text.matchAll(/\bzh:\s*['"]([^'"]{2,8})['"]/g)) {
    if (/(^|[^A-Za-z])OCR([^A-Za-z]|$)/.test(match[1])) push("OCR");
  }
  for (const match of text.matchAll(/\b(?:label|placeholder|aria-label)=["']([\u4e00-\u9fff]{2,8})["']/g)) push(match[1]);
  for (const match of text.matchAll(/Error\(\s*["']([\u4e00-\u9fff]{4,10})["']/g)) push(match[1]);
  if (text.includes("bb-project-card")) push("项目卡片");
  if (text.includes("内部共享")) push("内部共享");
  if (/\bCursor\b/.test(text) && !seen.has("Cursor")) {
    seen.add("Cursor");
    lines.push("界面「Cursor」");
  }
  if (/本机 Agent|云端 Agent/.test(text) && !seen.has("Agent")) {
    seen.add("Agent");
    lines.push("界面「Agent」");
  }
  if (/["']English["']/.test(text) && /简体中文|Italiano/.test(text) && !seen.has("English")) {
    seen.add("English");
    lines.push("界面「English」");
  }
  if (/["']Italiano["']/.test(text) && /简体中文|English/.test(text) && !seen.has("Italiano")) {
    seen.add("Italiano");
    lines.push("界面「Italiano」");
  }
  if (/["']登录["']/.test(text) && !seen.has("登录")) {
    seen.add("登录");
    lines.push("界面「登录」");
  }
  return lines.join("\n");
}

export function headingLabels(source) {
  const lines = [];
  const seen = new Set();
  const push = (name) => {
    const clean = String(name || "").trim();
    if (!/^[\u4e00-\u9fff]{2,8}$/.test(clean) || VAGUE_PLACE.test(clean) || GENERIC_LABEL.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    lines.push(`界面「${clean}」`);
  };
  for (const match of String(source || "").matchAll(/<h[1-3][^>]*>\s*([^<{]{2,16})\s*<\/h[1-3]>/g)) push(match[1]);
  for (const match of String(source || "").matchAll(/\blabel:\s*["']([\u4e00-\u9fff]{2,8})["']/g)) push(match[1]);
  return lines.join("\n");
}

export function screenLines(source) {
  const text = String(source || "");
  const messages = new Map();
  for (const match of text.matchAll(/(\w+)\s*:\s*\{[^{}]*?\bzh:\s*['"]([^'"]+)['"]/g)) {
    messages.set(match[1], match[2]);
  }
  const lines = [];
  const seen = new Set();
  const push = (name, route) => {
    const clean = String(name || "").split("·").pop().trim();
    if (clean.length < 2 || clean.length > 16 || /[{}$]/.test(clean)) return;
    const key = `${clean}|${route || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    lines.push(route ? `界面「${clean}」（${route}）` : `界面「${clean}」`);
  };
  for (const match of text.matchAll(/['"](\/[a-z][a-z0-9/_-]*)['"]\s*:\s*\{[^{}]*?\bzh:\s*['"]([^'"]+)['"]/g)) {
    push(match[2], match[1]);
  }
  for (const block of text.split(/if\s*\(/)) {
    const route = block.match(/pathname\.startsWith\(['"]([^'"]+)['"]\)/);
    if (!route) continue;
    const picked = block.match(/pick\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]\s*\)/);
    const key = block.match(/UI_MESSAGES\.(\w+)/);
    push(picked?.[1] || (key ? messages.get(key[1]) : ""), route[1]);
  }
  for (const match of text.matchAll(/「([\u4e00-\u9fff]{2,8})」(?:里|界面|页面)/g)) {
    push(match[1], "");
  }
  for (const match of text.matchAll(/(?:^|[\s{,])[A-Za-z][\w.-]*\s*:\s*["']([A-Z][A-Za-z][A-Za-z0-9]{3,15})["']/g)) {
    push(match[1], "");
  }
  for (const match of text.matchAll(/["']([\u4e00-\u9fff]{2,8})["']\s*:\s*["']([^"'\n]{1,48})["']/g)) {
    if (/[\u4e00-\u9fff，。！？]/.test(match[2])) continue;
    if (SCREENISH.test(match[1]) || match[1].length >= 4) push(match[1], "");
    if (/^[A-Z][A-Za-z][A-Za-z0-9]{3,15}$/.test(match[2])) push(match[2], "");
  }
  for (const match of text.matchAll(/\bzh:\s*['"]([^'"]{4,16})['"]/g)) {
    if (/[，。！？]/.test(match[1])) continue;
    if (/^[\u4e00-\u9fff]{4,8}$/.test(match[1]) || (/^[\u4e00-\u9fff]{2,3}$/.test(match[1]) && SCREENISH.test(match[1]))) push(match[1], "");
    for (const name of featureWindows(match[1])) {
      if (name.length >= 2 && name.length <= 8) push(name, "");
    }
  }
  for (const match of text.matchAll(/(?:^|\\n)([\u4e00-\u9fff]{2,8})\|[^|\n]{1,24}\|(\/[a-z][a-z0-9/_-]*)/g)) {
    push(match[1], match[2]);
  }
  for (const match of text.matchAll(/(?:['"][\w.-]{2,}['"]|[\w.-]{2,})\s*:\s*['"]([^'"\n]{2,16})['"]/g)) {
    if (/[，。！？]/.test(match[1])) continue;
    if (/^[\u4e00-\u9fff]{4,8}$/.test(match[1]) || (/^[\u4e00-\u9fff]{2,3}$/.test(match[1]) && SCREENISH.test(match[1]))) push(match[1], "");
    for (const name of featureWindows(match[1])) {
      if (name.length >= 2 && name.length <= 8) push(name, "");
    }
  }
  return lines.join("\n");
}

function askHitRank(hit) {
  const pathName = String(hit?.path || "").replace(/\\/g, "/");
  const line = String(hit?.line || "").trim();
  let score = 0;
  if (line) score += 50;
  if (/\.(tsx|jsx|vue)$/i.test(pathName)) score += 55;
  else if (/\.(ts|js)$/i.test(pathName)) score += 25;
  if (/(^|\/)(app|apps\/mobile|apps\/web|frontend|platform\/frontend)\//i.test(pathName)) score += 35;
  else if (/(^|\/)(src|apps|packages|platform|modules)\//i.test(pathName)) score += 15;
  if (/FormRow|Chip|TextInput|onChangeText|label=\{|placeholder=/.test(line)) score += 40;
  if (/(^|\/)(infra\/db|drizzle|seed|migration)/i.test(pathName)) score -= 25;
  if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(pathName)) score -= 80;
  if (/(^|\/)(docs\/|CHANGELOG|CHECKS\.md|README)/i.test(pathName)) score -= 30;
  if (!line && /\.(md)$/i.test(pathName)) score -= 20;
  return score;
}

export function collectAskHits(dir, terms, git) {
  if (!terms.length || typeof git !== "function") return [];
  const pattern = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const listed = git(dir, ["ls-files"]);
  const names = String(listed?.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && terms.some((term) => line.toLowerCase().includes(term.toLowerCase())));
  const grepped = git(dir, ["grep", "-n", "-I", "-i", "-E", pattern]);
  const hits = [];
  const seen = new Set();
  const pushHit = (pathName, line) => {
    const key = `${pathName}\0${line}`;
    if (!pathName || seen.has(key)) return;
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(pathName) && !line) return;
    seen.add(key);
    hits.push({ path: pathName, line });
  };
  for (const row of String(grepped?.stdout || "").split("\n")) {
    const match = row.match(/^([^:]+):\d+:(.*)$/);
    if (!match) continue;
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(match[1])) continue;
    pushHit(match[1], match[2].trim().slice(0, 180));
  }
  for (const name of names) pushHit(name, "");
  return hits.sort((a, b) => askHitRank(b) - askHitRank(a)).slice(0, 24);
}

function catalogLine(raw) {
  const text = String(raw || "")
    .replace(/`/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 500) return null;
  const routeOf = (route) => String(route || "").replace(/\/+$/, "");
  const screen = text.match(/^界面「([^」]{2,16})」(?:（(\/[a-z][a-z0-9/_-]*)）)?$/i);
  if (screen) {
    const route = routeOf(screen[2]);
    const name = screen[1].trim();
    return {
      kind: route ? "page" : "menu",
      name,
      route,
      detail: "",
      text: route ? `页面「${name}」（${route}）` : `应用里能看到「${name}」`,
    };
  }
  const table = text.match(/^\|?\s*(\/[a-z][a-z0-9/_-]*)\s*\|\s*([^|]{1,80})/i);
  if (table) {
    const detail = table[2].replace(/\*\*/g, "").trim();
    const name = detail.replace(/（.*$/, "").replace(/\(.*$/, "").trim();
    const route = routeOf(table[1]);
    if (name.length >= 2 && name.length <= 24 && route.length > 1) {
      return { kind: "page", name, route, detail, text: `页面「${name}」（${route}）` };
    }
  }
  const menuTable = text.match(/^\|\s*([\u4e00-\u9fffA-Za-z0-9·]{2,12})\s*\|\s*([^|]{2,80})/);
  if (menuTable && !/菜单|用来|说明|名称/.test(menuTable[1]) && !/^[-:：\s]+$/.test(menuTable[2])) {
    const name = menuTable[1].trim();
    const detail = menuTable[2].trim();
    return { kind: "menu", name, route: "", detail, text: `侧边栏「${name}」` };
  }
  const bullet = text.match(/^((?:[-*]\s*)?[^（(:：|]{2,22})（(\/[a-z][a-z0-9/_-]*)[^）]{0,16}）(?:[：:]\s*(.*))?/i);
  if (!bullet) return null;
  const name = bullet[1].replace(/^[#>*\-\s\d.]+/, "").trim();
  const route = routeOf(bullet[2]);
  if (name.length < 2 || name.length > 16 || route.length < 2) return null;
  return { kind: "menu", name, route, detail: String(bullet[3] || "").trim(), text: `侧边栏「${name}」（${route}）` };
}

function featureOverlaps(name, term) {
  const left = String(name || "");
  const right = String(term || "");
  if (left.length < 2 || right.length < 2) return false;
  const fold = (value) => value.replaceAll("登陆", "登录");
  if (left.includes(right) || right.includes(left) || fold(left).includes(fold(right)) || fold(right).includes(fold(left))) return true;
  const stem = (value) => value.replace(/(单|管理|审批|中心|页面|按钮)$/, "");
  const a = stem(left);
  const b = stem(right);
  return a.length >= 2 && a === b;
}

function entryLine(raw) {
  const clean = String(raw || "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/^>\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || clean.length > 220 || /^#+\s/.test(clean)) return "";
  const cue = /帮助|菜单|侧边栏/;
  const routePattern = /(?:^|[^A-Za-z0-9_])\/[a-z][a-z0-9/_-]*/i;
  if (!cue.test(clean) && !routePattern.test(clean)) return "";
  const start = clean.search(cue.test(clean) ? cue : routePattern);
  let slice = clean.slice(Math.max(0, start)).replace(/[。；].*$/, "").trim();
  const route = slice.match(/^(.*?(?:\/[a-z][a-z0-9/_-]*)[)）]?)/i);
  if (route && route[1].length >= 6 && route[1].length < slice.length) slice = route[1].trim();
  return slice.slice(0, 120);
}

function lineAnswersQuestion(line, terms) {
  const lower = line.toLowerCase();
  if (terms.some((term) => lower.includes(term.toLowerCase()))) return true;
  const aboutManual = terms.some((term) => term.includes("手册") || term.toLowerCase().includes("manual"));
  return aboutManual && /手册|帮助|manual/i.test(line);
}

function draftAskAnswerRaw({ question, documents, hits, excerpts, featureMap, graphFiles }) {
  const terms = askSearchTerms(question);
  const focusNames = existenceFocusNames(question);
  const asked = String(question || "").trim().slice(0, 80) || "这个问题";
  if (/功能地图/.test(asked) && /哪里|在哪|哪儿|位置|怎么找|怎么看/.test(asked)) {
    return ["功能地图在这个项目的「产品」页。", "判断：已经有了"].join("\n");
  }
  if (asksCapability(question) && !asksForNewCapability(question)) {
    const fromHits = capabilityAnswerFromHits(question, hits);
    if (fromHits) return fromHits;
  }
  if (/代码图谱/.test(asked) && /哪里|在哪|哪儿|位置|怎么找|怎么看/.test(asked)) {
    return ["代码图谱在这个项目的「产品」页，功能地图下面。", "判断：已经有了"].join("\n");
  }
  const files = (Array.isArray(graphFiles) ? graphFiles : [])
    .map((file) => String(file || "").trim())
    .filter((file) => file && !file.includes("..") && file.length <= 180)
    .slice(0, 6);
  if (files.length && asksCodePlace(asked) && !looksLikeDefect(asked)) {
    return ["相关代码在这些文件：", ...files.map((file) => `- \`${file}\``), "判断：已经有了"].join("\n");
  }
  const entries = [];
  const catalog = [];
  const sources = [];
  const pool = [featureMap, excerpts, documents, ...(hits || []).map((hit) => hit?.line)]
    .filter(Boolean)
    .join("\n");
  for (const raw of pool.split("\n")) {
    const item = catalogLine(raw);
    if (item && !catalog.some((have) => have.text === item.text)) catalog.push(item);
  }
  for (const name of focusNames) {
    if (catalog.some((item) => item.name === name)) continue;
    if (!pool.includes(name)) continue;
    catalog.push({ kind: "menu", name, route: "", detail: "", text: `应用里能看到「${name}」` });
  }
  const sentence = String(question || "").split("。")[0];
  const inSentence = (term) => term.length >= 2 && sentence.includes(term);
  const detailPiece = (item) =>
    String(item.detail || "")
      .split(/[、，,；;（）()]/)
      .map((part) => part.trim())
      .find(
        (piece) =>
          piece.length >= 3 &&
          piece.length <= 12 &&
          sentence.includes(piece) &&
          (SCREENISH.test(piece) ||
            terms.some((term) => piece === term || (term.length >= 3 && piece.includes(term)))),
      ) || "";
  const named = [];
  const exactNamed = catalog.some((item) => sentence.includes(item.name) && !VAGUE_PLACE.test(item.name) && !GENERIC_LABEL.test(item.name));
  for (const item of catalog) {
    const focusBare = focusNames.includes(item.name) && sentence.includes(item.name);
    const bare =
      !item.route &&
      !item.detail &&
      item.name.length >= 3 &&
      sentence.includes(item.name) &&
      (SCREENISH.test(item.name) || focusBare);
    const login = !exactNamed && /^([\u4e00-\u9fff]{2,4})登录$/.exec(item.name);
    const loginHead = login && !LOGIN_HEAD.test(login[1]) && sentence.includes(login[1]) ? login[1] : "";
    const nameTerm = loginHead ||
      terms
        .filter(
          (term) =>
            inSentence(term) &&
            term.length >= 2 &&
            item.name.startsWith(term) &&
            item.name.length - term.length <= 4,
        )
        .sort((a, b) => b.length - a.length)[0] || "";
    const piece = detailPiece(item);
    const loginPage =
      (item.name === "登录" || item.name === "登陆") && sentence.includes("登陆页")
        ? "登陆页"
        : (item.name === "登录" || item.name === "登陆") && sentence.includes("登录页")
          ? "登录页"
          : "";
    const shared = item.name === "内部共享" && sentence.includes("商品共享") ? "商品共享" : "";
    const language =
      item.name === "English" && sentence.includes("英文")
        ? "英文"
        : item.name === "Italiano" && sentence.includes("意大利语")
          ? "意大利语"
          : "";
    const latinTarget = item.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const spelled =
      latinTarget.length >= 5 && /[A-Za-z]/.test(item.name) && !/[\u4e00-\u9fff]/.test(item.name)
        ? (sentence.match(/[A-Za-z][A-Za-z0-9]*(?:[\s_-]+[A-Za-z0-9]+)*/g) || []).find(
            (span) => span.toLowerCase().replace(/[^a-z0-9]/g, "") === latinTarget,
          ) || ""
        : "";
    const because =
      loginPage ||
      shared ||
      language ||
      spelled ||
      (focusBare || bare ? item.name : sentence.includes(item.name) ? item.name : nameTerm || piece);
    if (!because || !sentence.includes(because)) continue;
    const shorter = sentence.includes(item.name)
      ? []
      : catalog
          .filter((other) => other.route && other.route === item.route && other.name.length < item.name.length)
          .sort((a, b) => a.name.length - b.name.length || (a.kind === "menu" ? -1 : 1));
    const chosen = shorter[0] || item;
    chosen.because = because;
    chosen.alias = Boolean(shorter[0] && shorter[0] !== item);
    chosen.viaDetail = Boolean(piece) && !sentence.includes(item.name);
    chosen.quote =
      loginPage ||
      shared ||
      language ||
      spelled ||
      (!chosen.detail && !sentence.includes(chosen.name) && sentence.includes(because) && (because.length >= 4 || because === loginHead)
        ? because
        : "");
    const sameRoute = chosen.route ? named.findIndex((have) => have.route === chosen.route) : -1;
    if (sameRoute >= 0) {
      const existing = named[sameRoute];
      if (sentence.includes(chosen.name) && chosen.name.length > existing.name.length) named[sameRoute] = chosen;
      continue;
    }
    if (named.some((have) => have.name === chosen.name)) continue;
    named.push(chosen);
  }
  const compact = named.filter(
    (item) =>
      !named.some(
        (other) =>
          other.name !== item.name &&
          sentence.includes(other.name) &&
          other.name.includes(item.name) &&
          other.name.length > item.name.length,
      ),
  );
  named.length = 0;
  named.push(...compact);
  for (const raw of pool.split("\n")) {
    const line = entryLine(raw);
    if (!line || !lineAnswersQuestion(line, terms) || entries.includes(line)) continue;
    const grounded = terms.some(
      (term) =>
        term.length >= 3 &&
        sentence.includes(term) &&
        (line.includes(term) || ((term.includes("手册") || term.toLowerCase().includes("manual")) && /手册|manual/i.test(line))),
    );
    if (!grounded) continue;
    entries.push(line);
  }
  const whereAsked = /在哪里|在哪|怎么找|怎么看|怎么进|哪儿/.test(question);
  const usefulLine = (line) => {
    const names = [...String(line).matchAll(/「([^」]{2,16})」/g)].map((match) => match[1]);
    if (!names.length) return true;
    if (names.some((name) => !VAGUE_PLACE.test(name))) return true;
    return names.some((name) => name === "登录" || name === "登陆") && /登录后|登陆后|登陆页|登录页|无法进入/.test(sentence);
  };
  const finish = (lines) => {
    const concrete = lines.filter(usefulLine);
    const quotes = [...concrete.join("").matchAll(/「([^」]{2,16})」/g)].map((match) => match[1]);
    const screenQuotes = quotes.filter((name) => SCREENISH.test(name));
    const placeName =
      (screenQuotes.length ? screenQuotes : quotes).sort(
        (a, b) => b.length - a.length || sentence.indexOf(a) - sentence.indexOf(b),
      )[0] || "";
    const place = (placeName === "登录" || placeName === "登陆") && sentence.includes("登陆页") ? "登陆页" : placeName;
    const spokenLines =
      place === "登陆页"
        ? concrete.map((line) => line.replaceAll("「登录」", "「登陆页」").replaceAll("「登陆」", "「登陆页」"))
        : concrete;
    const asksForNew = asksForNewCapability(question);
    if (asksCapability(question)) {
      if (asksForNew) return [newFeatureAnswer(question, place), ...spokenLines, "判断：建议报障"].join("\n");
      const seen = place ? `应用里能看到「${place}」。` : spokenLines[0] || "";
      return [seen, "这一问是在核对现在能不能做。查表还没对照到代码里的做法。", "判断：没有把握"]
        .filter(Boolean)
        .join("\n");
    }
    if (asksLooseExistence(question)) {
      const seen = place ? `应用里能看到「${place}」。` : spokenLines[0] || "";
      return [seen, "还确认不了你问的那一项现在有没有。", "判断：没有把握"].filter(Boolean).join("\n");
    }
    const existence = asksExistence(question);
    const focusHit = focusNames.some(
      (name) =>
        spokenLines.some((line) => line.includes(`「${name}」`) || line.includes(name)) ||
        concrete.some((line) => line.includes(`「${name}」`) || line.includes(name)),
    );
    if (existence && !looksLikeDefect(question)) {
      if (focusHit || (spokenLines.length && focusNames.some((name) => quotes.includes(name)))) {
        return ["现在可以这样做：", ...spokenLines, "判断：已经有了"].join("\n");
      }
      if (spokenLines.length || place) {
        return [newFeatureAnswer(question, place || ""), "判断：建议报障"].join("\n");
      }
      return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
    }
    if (whereAsked && !looksLikeDefect(question) && !asksForNew) {
      if (!spokenLines.length) return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
      if (!spokenLines.some((line) => whereAnswerIsConcrete(line))) {
        return [spokenLines[0], "查到名字，还没对上菜单或地址。", "判断：没有把握"].join("\n");
      }
      return ["现在可以这样做：", ...spokenLines, "判断：已经有了"].join("\n");
    }
    if (asksForNew) {
      return [newFeatureAnswer(question, place), ...spokenLines, "判断：建议报障"].join("\n");
    }
    if (asksBehaviorConfirm(question)) {
      if (place || spokenLines.length) {
        return [
          place ? `应用里能看到「${place}」。` : spokenLines[0],
          ...spokenLines.filter((line) => !place || !line.includes(`「${place}」`)),
          "还确认不了会不会按你说的那样。请补充实际结果，或再问一次让我对照代码。",
          "判断：没有把握",
        ]
          .filter(Boolean)
          .join("\n");
      }
      return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
    }
    if (asksExplanation(question)) {
      const seen = place ? `应用里能看到「${place}」。` : spokenLines[0] || "";
      return [
        seen,
        "这一问是在问这个功能做什么用、现在怎么处理。查表还没对照到代码里的说明，接下来会对照代码再答。",
        "判断：没有把握",
      ]
        .filter(Boolean)
        .join("\n");
    }
    const hint = place
      ? `这是现有功能坏了。请写清：在${place}做了什么、实际怎样。`
      : "这是现有功能坏了。请写清：哪个页面、做了什么、实际怎样。";
    return [hint, ...spokenLines, "判断：建议报障"].join("\n");
  };
  const phrase = (item) => {
    const quoted = item.quote ? item.text.replaceAll(`「${item.name}」`, `「${item.quote}」`) : item.text;
    const inName = terms.some((term) => featureOverlaps(item.name, term) && item.name.includes(term.slice(0, 2)));
    if (inName || !item.detail) return quoted;
    const term = terms.find((itemTerm) => item.detail.includes(itemTerm) || featureOverlaps(item.detail, itemTerm));
    const clause = String(item.detail || "")
      .split(/[、，,；;]/)
      .map((part) => part.trim())
      .find((part) => term && (part.includes(term) || featureOverlaps(part, term)));
    const spoken = String(item.detail || "")
      .split(/[、，,；;（）()]/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 2 && part.length <= 12 && sentence.includes(part))
      .sort((a, b) => b.length - a.length)[0];
    if (spoken && spoken !== item.name) return `${quoted}，其中有${spoken}`.slice(0, 140);
    if (!clause || clause === item.name) return quoted;
    return `${quoted}，其中有${clause}`.slice(0, 140);
  };
  const aboutManual = terms.some((term) => term.includes("手册") || term.toLowerCase().includes("manual"));
  const strong = entries.filter((line) => /手册|manual/i.test(line) && /\/[a-z]/i.test(line));
  if (aboutManual && strong.length) return finish([strong[0]]);
  if (named.length) {
    named.sort((a, b) => {
      const rank = (item) => {
        const index = sentence.indexOf(item.name);
        if (index >= 0) return index;
        const via = sentence.indexOf(item.because || "");
        return via >= 0 ? via + 20 : 100;
      };
      const routed = (item) => (item.route ? 0 : 1);
      const screenRank = (item) => (VAGUE_PLACE.test(item.quote || item.name) ? 2 : SCREENISH.test(item.name) ? 0 : 1);
      return screenRank(a) - screenRank(b) || b.name.length - a.name.length || rank(a) - rank(b) || routed(a) - routed(b);
    });
    const focused = named.filter(
      (item) =>
        sentence.includes(item.name) ||
        (item.quote && sentence.includes(item.quote)) ||
        (item.alias && item.because && sentence.includes(item.because)) ||
        (item.viaDetail && item.because && sentence.includes(item.because)),
    );
    const exact = focused.filter((item) => sentence.includes(item.name) && !VAGUE_PLACE.test(item.name));
    const picked = exact.length ? exact : focused;
    if (asksExistence(question) && focusNames.length) {
      const hitFocus = named.filter((item) =>
        focusNames.some((name) => item.name === name || item.quote === name || featureOverlaps(item.name, name)),
      );
      if (hitFocus.length) {
        const lines = [];
        const placeItem = named.find(
          (item) => !hitFocus.includes(item) && sentence.includes(item.name) && SCREENISH.test(item.name),
        );
        if (placeItem) lines.push(phrase(placeItem));
        for (const item of hitFocus) {
          const line = phrase(item);
          if (!lines.includes(line)) lines.push(line);
          if (lines.length >= 2) break;
        }
        return finish(lines);
      }
    }
    const shown = [];
    const menu = picked.find((item) => item.kind === "menu");
    if (menu) shown.push(phrase(menu));
    for (const item of picked) {
      if (item.kind !== "page" || shown.some((line) => line.includes(item.name))) continue;
      shown.push(phrase(item));
      if (shown.length >= 2) break;
    }
    if (shown.length) return finish(shown.slice(0, 2));
  }
  const shown = (strong.length ? strong : entries).slice(0, strong.length ? 1 : 2);
  for (const hit of hits || []) {
    const pathName = String(hit?.path || "").replace(/\\/g, "/").trim();
    if (/\.md$/i.test(pathName) && !pathName.includes("..") && !sources.includes(pathName)) sources.push(pathName);
  }
  if (shown.length) return finish(shown);
  const places = placesIn(sentence).filter((name) => SCREENISH.test(name) && !VAGUE_PLACE.test(name));
  const spoken = featureWindows(sentence)
    .map((name) => name.replace(/^(选择|点击|直接|放到|进入|使用|打开|新增|增加|没有|不能|无法)/, ""))
    .filter((name) => name.length >= 4 && sentence.includes(name) && !VAGUE_PLACE.test(name))
    .sort((a, b) => b.length - a.length)[0] || "";
  const said = spoken.length >= (places[0] || "").length ? spoken : places[0];
  if (said && !(whereAsked && !looksLikeDefect(question))) return finish([`你说的是「${said}」。`]);
  if (!whereAsked && asksForNewCapability(question)) {
    return `${newFeatureAnswer(question, "")}\n判断：建议报障`;
  }
  if (asksCapability(question)) {
    return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
  }
  if (asksBehaviorConfirm(question)) {
    return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
  }
  if (asksExplanation(question)) {
    return "这一问是在问功能做什么用、现在怎么处理。查表还没对照到代码里的说明。\n判断：没有把握";
  }
  if (looksLikeDefect(question)) return "这是现有功能坏了。请写清：哪个页面、做了什么、实际怎样。\n判断：建议报障";
  if (sources.length && whereAsked) return `文档里提到这件事，但没有写清在应用的哪个菜单或页面进入。\n判断：没有把握`;
  if (!whereAsked && (sources.length || /优化|希望|应该/.test(question))) {
    return `${newFeatureAnswer(question, "")}\n判断：建议报障`;
  }
  return "还确认不了。请补充：哪个页面、做了什么、实际怎样。\n判断：没有把握";
}

export function draftAskAnswer(input) {
  return withFilingAdvice(input?.question, draftAskAnswerRaw(input));
}

export function buildAskArgv({ agent = "cursor", cwd, prompt, sessionId }) {
  const kind = STANDARD_AGENT_ORDER.includes(agent) ? agent : "cursor";
  const usable = usableAskSession(sessionId);
  const session = agentCanResume(kind, usable) ? usable : "";
  if (kind === "zcode") {
    return [
      "zcode",
      "-p",
      prompt,
      "--mode",
      "guarded",
      "--output-format",
      "stream-json",
      "--no-color",
      "--cwd",
      cwd,
      "--disallowed-tools",
      "Write,Edit,Bash",
      ...(session ? ["--resume", session] : []),
    ];
  }
  if (kind === "dsh") {
    return [
      "dsh",
      "--profile",
      "headless",
      "--json",
      "--permission-mode",
      "read-only",
      "--approval-policy",
      "never",
      ...(session ? ["--session-id", session] : []),
      prompt,
    ];
  }
  if (kind === "hermes") {
    return [
      "hermes",
      "chat",
      "-q",
      prompt,
      "--oneshot",
      "--format",
      "stream-json",
      "--in",
      cwd,
      "-t",
      "web,file",
      ...(session ? ["--resume", session] : []),
    ];
  }
  const args = [
    "agent",
    "-p",
    "--mode",
    "ask",
    "--sandbox",
    "enabled",
    "--trust",
    "--output-format",
    "stream-json",
    "--stream-partial-output",
    "--workspace",
    cwd,
  ];
  if (session) args.splice(2, 0, "--resume", session);
  args.push(prompt);
  return args.filter((part) => part !== "--force" && part !== "--yolo" && part !== "-f" && part !== "--approve-mcps");
}

export function askEnv(base) {
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (key.startsWith("BUGBOARD_") || key === "WAKE_SECRET") delete env[key];
  }
  const home = String(env.HOME || "").trim();
  const parts = String(env.PATH || "")
    .split(":")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const extra of [`${home}/.local/bin`, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean)) {
    if (extra && !parts.includes(extra)) parts.unshift(extra);
  }
  env.PATH = parts.join(":");
  return env;
}

export function callbackAllowed(callbackUrl, bugboardUrl) {
  let url;
  try {
    url = new URL(String(callbackUrl || ""));
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.pathname !== "/api/ask/callback" && url.pathname !== "/api/ask/optimizations/callback") return false;
  if (url.username || url.password) return false;
  const base = String(bugboardUrl || "").trim();
  if (!base) {
    return url.hostname === "127.0.0.1" || url.hostname === "localhost";
  }
  try {
    return url.origin === new URL(base).origin;
  } catch {
    return false;
  }
}

function stringValue(value) {
  return typeof value === "string" ? value : "";
}

function payloadOf(data) {
  return data.payload && typeof data.payload === "object" ? data.payload : {};
}

function findTool(data) {
  const payload = payloadOf(data);
  if (data.type === "model.streaming" && payload.kind === "tool_call") {
    return {
      name: stringValue(payload.toolName),
      path: stringValue(payload.input?.path || payload.input?.file_path || payload.input?.target_file),
      command: stringValue(payload.input?.command),
    };
  }
  const call = data.tool_call || data.toolCall;
  if (call && typeof call === "object") {
    if (typeof call.name === "string") {
      return {
        name: call.name,
        path: stringValue(call.args?.path || call.args?.file_path || call.args?.target_file),
        command: stringValue(call.args?.command),
      };
    }
    for (const [key, value] of Object.entries(call)) {
      if (!value || typeof value !== "object") continue;
      const args = value.args && typeof value.args === "object" ? value.args : value;
      return {
        name: key,
        path: stringValue(args.path || args.file_path || args.target_file),
        command: stringValue(args.command),
      };
    }
  }
  if (data.type === "tool_use" || data.type === "tool_call") {
    return {
      name: stringValue(data.name || data.tool),
      path: stringValue(data.input?.path || data.input?.file_path),
      command: stringValue(data.input?.command),
    };
  }
  return null;
}

function extractText(data) {
  if (data.type === "model.streaming") {
    const payload = payloadOf(data);
    if (payload.kind === "text_delta" && typeof payload.delta === "string") return payload.delta;
    return "";
  }
  if (typeof data.text === "string" && (data.type === "text" || data.type === "delta" || data.type === "assistant")) {
    return data.text;
  }
  const content = data.message?.content;
  if (Array.isArray(content)) {
    return content
      .filter((item) => item && item.type === "text" && typeof item.text === "string")
      .map((item) => item.text)
      .join("");
  }
  if (typeof data.delta === "string") return data.delta;
  if (typeof data.delta?.text === "string") return data.delta.text;
  return "";
}

function statusPath(filePath) {
  const text = String(filePath || "").replace(/\\/g, "/");
  if (!text || text.length > 180 || /(^|\/)\.env|id_rsa|credentials|secret/i.test(text)) return "正在查看代码";
  const relative = text.includes("/src/") ? text.slice(text.indexOf("/src/") + 1) : text.split("/").slice(-3).join("/");
  return `正在查看 ${relative}`.slice(0, 240);
}

function errorText(data) {
  const payload = payloadOf(data);
  if (data.type === "status" && payload.phase === "turn_end" && payload.reason?.kind === "error") {
    return errorFromObject(payload.reason.error);
  }
  if (data.type === "final" && payload.reason?.kind === "error") {
    return errorFromObject(payload.reason.error);
  }
  if (data.type === "turn.error" || data.type === "turn.failed" || data.type === "error") {
    return errorFromObject(payload.error || data.error) || stringValue(data.message) || "Agent 执行失败";
  }
  if (data.type === "model.request.failed" || payload.kind === "model_request_failed") {
    return errorFromObject(payload.error) || stringValue(payload.message) || "模型请求失败";
  }
  return "";
}

function errorFromObject(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const message = stringValue(error.message) || stringValue(error.underlyingErrorMessage) || stringValue(error.error);
    const code = stringValue(error.code) || stringValue(error.type);
    const status = error.status ? `HTTP ${error.status}` : "";
    return [code, status, message].filter(Boolean).join("：").slice(0, 1200);
  }
  return "";
}

export function parseAskStreamLine(line) {
  const raw = String(line || "").trim();
  if (!raw.startsWith("{")) return { kind: "ignore" };
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { kind: "ignore" };
  }
  if (!data || typeof data !== "object") return { kind: "ignore" };
  const payload = payloadOf(data);
  const sessionId = usableAskSession(
    data.session_id || data.sessionId || payload.sessionId || data.session_id || ""
  );
  const failure = errorText(data);
  if (failure) return { kind: "error", text: failure, sessionId };
  const tool = findTool(data);
  if (tool) {
    const shell = /shell|bash|command|terminal|exec/i.test(tool.name);
    if ((WRITE_NAME.test(tool.name) && !/read/i.test(tool.name)) || (shell && MUTATING_SHELL.test(tool.command))) {
      return { kind: "write", name: tool.name, command: tool.command };
    }
    return { kind: "status", text: statusPath(tool.path) };
  }
  if (data.type === "turn.completed") {
    if (payload.resultType && payload.resultType !== "success") {
      return {
        kind: "error",
        text: stringValue(payload.errorMessage) || `Agent 未完成：${payload.resultType}`,
        sessionId,
      };
    }
    return sessionId ? { kind: "session", sessionId } : { kind: "ignore" };
  }
  if (data.type === "result" || data.type === "done" || data.type === "final") {
    const resultText =
      typeof data.result === "string"
        ? data.result
        : typeof data.response === "string"
          ? data.response
          : typeof data.text === "string"
            ? data.text
            : typeof payload.text === "string"
              ? payload.text
              : typeof payload.response === "string"
                ? payload.response
                : "";
    const exitCode = Number(data.exit_code ?? payload.exit_code ?? 0);
    if ((data.is_error || (Number.isFinite(exitCode) && exitCode !== 0)) && !resultText) {
      return { kind: "error", text: "Agent 执行失败", sessionId };
    }
    if (Number.isFinite(exitCode) && exitCode !== 0) {
      return { kind: "result", text: resultText, sessionId, exitCode };
    }
    return { kind: "result", text: resultText, sessionId };
  }
  if (data.type === "user") {
    return sessionId ? { kind: "session", sessionId } : { kind: "ignore" };
  }
  if (data.type === "assistant" && (data.model_call_id || typeof data.timestamp_ms !== "number")) {
    return sessionId ? { kind: "session", sessionId } : { kind: "ignore" };
  }
  const text = extractText(data);
  if (text) return { kind: "text", text, sessionId };
  if (sessionId) return { kind: "session", sessionId };
  return { kind: "ignore" };
}
