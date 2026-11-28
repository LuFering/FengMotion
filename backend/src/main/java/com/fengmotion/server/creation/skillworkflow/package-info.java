/**
 * 来源技能步骤运行（契约 skills.md §9 / skill-workflow）。
 *
 * <p>把一份工作流固定的接入步骤落到项目上：每次「运行这一步」都复用既有 CreationJobs 的只改稿草稿作业，
 * 不自动渲染、不把 N 步变成 N 次整片制作。完成状态只来自本次作业结果与受控记录
 * （{@code .fengmotion/skill-workflow.json} 步骤台账 + 作业收尾 + 产物 hash），不从旧版本或文件存在推断。</p>
 *
 * <p>{@code domain} 只放不可变的步骤与状态视图；{@code service} 负责台账持久化、步骤校验和作业对账；
 * {@code api} 只做 HTTP 适配。模块只向下依赖 {@code project} / {@code skill} / {@code creation} 自身，
 * 与 {@code CreationJobs} 的装配通过 setter 懒注入避免 Bean 环。</p>
 */
package com.fengmotion.server.creation.skillworkflow;
