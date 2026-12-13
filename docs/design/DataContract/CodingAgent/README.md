# Shots Uno — Data Contract v1 Coding Agent Package

本包包含可直接交给 Coding Agent 的执行材料。

## 文件清单

- `00_CODING_AGENT_INSTRUCTIONS.md` — 直接执行指令。建议作为 Agent 的主任务提示词。
- `01_Data_Contract_v1_Decision_Baseline.md` — Data Contract v1 的决策基线，Agent 实现时必须遵守。
- `02_DELIVERY_CHECKLIST.md` — 交付验收清单，便于审查 Agent 的完成情况。

## 使用方法

1. 将本包中的三个文件放入 Shots Uno 仓库，例如 `docs/agent-tasks/data-contract-v1/`。
2. 在 Coding Agent 中打开 Shots Uno 仓库。
3. 将 `00_CODING_AGENT_INSTRUCTIONS.md` 的内容作为任务指令，或直接让 Agent 阅读该文件。
4. 要求 Agent 先做仓库审计和决策冲突检查，再实施修改。
5. 不要把本包误认为已经生成了最终 JSON Schema 或实现代码；本包是实施决策和执行规范。最终 Schema、TypeScript、Resolver、示例和测试应由 Agent 在实际仓库中生成并验证。

## 范围说明

Document Package Spike 与 Data Contract 重建互不依赖。本包只规定 Data Contract v1 的实现工作，不声称 Document Package 行为已经验证。
