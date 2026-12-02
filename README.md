# dsh-superagent

> **Research prototype for reference only, not an official DeepSeek product.** This code grew out of our team's day-to-day development work, with much of the engineering done by coding agents. Treat it as research code, not production-ready software. It may still contain bugs, and its coding style and engineering practices may be inconsistent. Review and adapt it before using it in your own environment.
>
> We have adapted it for publication, so it is not identical to our internal version or the implementation described in *Exploring Super-agent Design: Towards a More Autonomous Agent System*. Some designs discussed in the article are directions for future development and are not implemented in this prototype.

dsh-superagent is a proactive coding agent for one GitHub repository, packaged as a bundle for [DeepSeek Harness](https://www.deepseek.com/en/harness/). It listens to GitHub and, optionally, Feishu. When someone allowed asks the agent for work, it opens a work item, works on it in its own agent session and directory, and answers in the original conversation, for example with a pull request. A web panel shows what needs a person.

It is also a way of working with an agent: **take as little human attention as possible, and give as much value as possible.** An agent that can act for a whole team can also waste a whole team's attention, so it acts only when asked or when a rule the team wrote allows it, and speaks only when someone must act or can use a result. [docs/000-philosophy.md](docs/000-philosophy.md) explains the principle and what it asks of the operator.

Feishu direct messages keep separate topics isolated: a new top-level request starts its own Thread, and replies stay with that topic. Worker answers are delivered to the reported question even when the router requests a result. Upgrades split previously merged direct-chat Threads without replaying old work; back up the database before upgrading, as [006 Deployment](docs/006-deployment.md) describes.

飞书来源的 `receiptReplies` 可启用收到即确认：名单内用户的新私聊或 @ 请求入库后，在原消息上添加 `OnIt` 表情，通用确认不发文字；当前任务的追问和暂停状态仍以文字反馈。不等待模型，也不代表已接受任务。接收回执独立于普通答复发送；具体处理计划和结果仍由智能体给出。消息 ID 和飞书的机器人表情记录保证去重，失败重试而不回退为通用文字，超过 `receiptMaxAgeSeconds`（默认 300 秒）的历史消息不补发。`receiptSilence` 按启用的策略规则 ID 和请求正则表达式保留静默，并覆盖该规则工单所在话题的追问。默认关闭，不增加提示词或模型工具调用。

## Setup

Setup has many steps, so an agent does it with you. Ask your coding agent:

> Read SETUP.md in this repository and set up dsh-superagent with me.

It asks one short question at a time, shows the full plan once, and then installs and configures everything. [SETUP.md](SETUP.md) is what it follows.

## Documentation

Read the numbered documents in order; each builds only on the ones before it.

- [000 Philosophy](docs/000-philosophy.md)
- [001 Domain model](docs/001-domain.md)
- [002 Authorization](docs/002-authorization.md)
- [003 Execution](docs/003-execution.md)
- [004 Prompts](docs/004-prompts.md)
- [005 Panel](docs/005-panel.md)
- [006 Deployment](docs/006-deployment.md): manual setup, configuration, upgrades and troubleshooting
- [007 Architecture](docs/007-architecture.md)
- [008 Cookbook](docs/008-cookbook.md): adding a Source

## Development

`pnpm check` runs the typecheck, the tests and the build.

## License

[MIT](LICENSE)
