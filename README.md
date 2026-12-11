# agent2api-agentrouter

AgentRouter 的 Agent2API 提供商插件，兼容 Magpie / OpenCode 插件接口。支持模型调用、余额查询与每日签到。

提供商显示名称为 **AgentRouter**。提供商页面和插件卡片使用随包内嵌的 [AgentRouter 国内站图标](https://ps.air-outer.com/logo.png)，详见 [图标说明](assets/THIRD_PARTY_NOTICES.md)。

## 功能

- 使用 AgentRouter 国际站或国内站账号登录。
- 使用账号可用的 AgentRouter 模型：GPT 走 OpenAI Responses，Gemini 走原生 Gemini API。
- 在账号的「余额」列查看钱包余额、账户额度、今日消费和每日签到状态。
- 由宿主调度每日签到。

## 安装

在 Agent2API 的「插件」页面安装脚本插件，填入以下来源。

```text
github:Hal-Wang17/agent2api-agentrouter
```

加载后，在账号页面选择 `agentrouter`。如果此前安装过上游版本，请先备份 Agent2API 数据。两个包由各自的包名识别，同时安装时可能分配带后缀的提供商 ID。

Magpie 用户也可以在终端安装。

```bash
magpie plugin add github:Hal-Wang17/agent2api-agentrouter
```

安装后，在 Magpie 的 AgentRouter 提供商页面登录。

## 登录

1. 选择 **AgentRouter 国际站（agentrouter.org）** 或 **国内站（ps.air-outer.com）**。
2. 依次填写四个字段：
   - AgentRouter 账号
   - 账号密码
   - API Key（可留空）
   - 系统访问令牌（可留空）

四项凭据用途不同，不能互相替代：

- 账号和密码用于登录和签到。
- API Key 用于模型列表和模型调用。
- 系统访问令牌用于查询余额、消费统计和签到记录。查询不会登录或触发签到。

**留空 API Key 和系统访问令牌时：**

- 插件会用本次登录会话查找名为 `magpie` 的模型 API Key；没有则创建。`/api/token` 返回的 key 不带 `sk-`，插件保存时会补上。
- 系统访问令牌为空时，插件会从登录会话读取账号的访问令牌；账号还没有令牌时自动创建。
- 登录会话只用于本次自动获取凭据，不会保存，也不会用于模型请求。自动获取失败时，登录会失败；可以重新登录并在对应字段填写值。

站点选择决定模型和登录使用哪个 AgentRouter 站点，签到也使用所选站点。余额查询优先使用所选站点，站点暂时不可用时自动尝试另一个站点。

登录时会用 API Key 请求一次 `/v1/models`，确认 Key 可用。Key 无效时登录直接失败；账号没有可用模型时，模型列表保持为空，不会填入兜底模型。

也可以在终端登录：

```bash
magpie plugin login agentrouter
```

不支持 OAuth 或浏览器授权；登录会话仅用于自动获取凭据。

## 使用

### 模型

在 Magpie 中选择 AgentRouter 模型即可。可用模型以账号实际返回的列表为准；列表变化时，以 Magpie 中刷新后的结果为准。

插件按模型选择上游协议，使用账号所选的国内站或国际站：

| 模型 | 上游协议 | 请求路径 |
| --- | --- | --- |
| GPT | OpenAI Responses | `/v1/responses` |
| Gemini | 原生 Gemini API | `/v1beta/models/{model}:streamGenerateContent?alt=sse` |

客户端直接接入时，GPT 请选 **OpenAI Responses**，Gemini 请选 **Gemini API**；Gemini 请求不会回退到 OpenAI Chat Completions。已添加的账号可在更新插件后刷新模型列表，无需重新登录。

模型的能力、上下文限制和思考等级通过 `@opencode-ai/models` 从 models.dev 目录读取。插件不缓存目录数据；Magpie 会缓存模型列表并按计划刷新，因此刷新频率由 Magpie 控制。目录中没有记录的模型只显示账号接口提供的字段。

### 余额

在 Agent2API 的「账号 → 余额」列查看并刷新。Magpie 用户也可以执行：

```bash
magpie quota agentrouter
```

余额查询使用系统访问令牌和用户 ID。读取失败时会显示原因及“剩余额度未知”。用原令牌再次成功查到同一账号的余额后，Agent2API 会清除旧版因余额查询失败留下的「需要重新登录」提示。

余额列采用与 ChatflowsAI 相同的卡片布局：

- **钱包余额**：账户当前可用余额，单位 USD。
- **账户额度**：显示剩余额度和已用比例。站点没有单独返回账户额度上限，卡片用「钱包余额 + 累计消费」作总额度。
- **今日消费**：格式为 `3.4700 USD · 251 次请求 · 26037 tokens`，数值以账号在所查询站点的实际账单为准。统计从北京时间零点开始，tokens 为输入与输出之和。日志不完整时，请求数和 tokens 显示为未知；已查到的金额仍会显示。
- **每日签到**：有当天的签到奖励记录时显示「本轮已签到」，右侧显示距下一个北京时间零点的倒计时，例如 `20时19分`。读完当天记录未找到时显示「未见签到记录」，无法确认时显示「签到未确认」。

### 每日签到

在 Magpie 中开启 AgentRouter 的每日签到。Magpie 负责按日调度，插件使用账号密码登录并读取站点的签到状态，不需要额外的本地定时任务。

## 可选设置

遇到限流时，插件会返回建议等待时间，默认 10 秒。需要调整时，在 Magpie 的插件选项中设置 `retryAfterSeconds`。

## 常见问题

**看不到模型？**

检查 API Key 是否填写正确，或重新登录让插件自动获取。模型列表以账号实际可用的模型为准。

**余额显示未知？**

可能是站点接口暂时不可用、返回了验证页面，或系统访问令牌需要更新。稍后重试；这不代表账号一定失效。

**登录失败？**

核对账号、密码、API Key 和系统访问令牌四项内容。留空的字段会尝试自动获取；自动获取失败时，请重新登录并填写对应字段。账号密码与 API Key 不能混用。

**为什么提供商 ID 为 `agentrouter-plugin`？**

Magpie 中已有同 ID 的旧提供商。插件仍可正常使用；如需恢复 `agentrouter` 前缀，可移除或重命名旧提供商。

## 凭据安全

四项凭据保存在运行 Magpie 的服务器上，不会只留在浏览器。自动获取时使用的登录会话不会保存，也不会用于模型请求。请只在可信服务器使用，并保护 Magpie 的数据目录；不要把凭据发到聊天、截图、Issue 或 Git 仓库。

## 链接

- [贡献指南](CONTRIBUTING.md)
- [变更记录](CHANGELOG.md)
- [MIT 许可证](LICENSE)

## 上游来源

本项目基于 [asterwyx/magpie-agentrouter](https://github.com/asterwyx/magpie-agentrouter/tree/0bca1a54aae1d1a1371e8d11acf19933f8f5c192) 的代码独立维护。源码沿用 [MIT 许可证](LICENSE)。
