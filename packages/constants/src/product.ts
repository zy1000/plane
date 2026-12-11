/**
 * 产品上用到的权限 key。产品没有自己的 key：产品对象上的 my_permission_keys 由后端算好
 * （workspace.* 照工作区；project.* 取各关联项目的并集，产品负责人 / 持 workspace.product.edit 的人全有）。
 * 能不能看产品由「公开 / 负责人 / 评审人 / 关联项目成员」决定，不看 key。
 */

/** 编辑产品设置（名称 / 代号 / 字典字段 / 负责人 / 可见性 / 描述） */
export const PRODUCT_SETTINGS_EDIT_PERMISSION_KEY = "workspace.product.edit" as const;
/** 删除产品 */
export const PRODUCT_SETTINGS_DELETE_PERMISSION_KEY = "workspace.product.delete" as const;
/** 编辑产品集（基本信息 / 集内产品的添加与移出） */
export const PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY = "workspace.product_set.edit" as const;
/** 删除产品集 */
export const PRODUCT_SET_SETTINGS_DELETE_PERMISSION_KEY = "workspace.product_set.delete" as const;
/** 新建需求（手动录入 / 标准库导入 / Excel 导入） */
export const PRODUCT_REQUIREMENT_CREATE_PERMISSION_KEY = "project.requirement.create" as const;
/** 编辑需求内容 / 状态 / 模块归属 / 附件 */
export const PRODUCT_REQUIREMENT_EDIT_PERMISSION_KEY = "project.requirement.edit" as const;
/** 删除需求（单删 / 批量删） */
export const PRODUCT_REQUIREMENT_DELETE_PERMISSION_KEY = "project.requirement.delete" as const;
/** 导出需求 */
export const PRODUCT_REQUIREMENT_EXPORT_PERMISSION_KEY = "project.requirement.export" as const;
/** 需求模块树增删改 */
export const PRODUCT_REQUIREMENT_MODULE_MANAGE_PERMISSION_KEY = "project.requirement_module.manage" as const;
/** 提交需求评审 */
export const PRODUCT_CHANGE_REQUEST_SUBMIT_PERMISSION_KEY = "project.change_request.create" as const;
/** 建 / 改 / 删需求基线 */
export const PRODUCT_BASELINE_MANAGE_PERMISSION_KEY = "project.requirement_baseline.manage" as const;
/** 产品侧关联 / 解除关联项目 */
export const PRODUCT_PROJECT_LINK_MANAGE_PERMISSION_KEY = "workspace.product.edit" as const;
/** 产品集侧关联 / 解除关联项目 */
export const PRODUCT_SET_PROJECT_LINK_MANAGE_PERMISSION_KEY = "workspace.product_set.edit" as const;
/** 产品侧的需求 ↔ 用例关联 */
export const PRODUCT_TEST_CASE_LINK_MANAGE_PERMISSION_KEY = "project.requirement.edit" as const;
/** 产品侧测试用例权限（导入并入新建） */
export const PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY = "project.test_case.view" as const;
export const PRODUCT_TEST_CASE_CREATE_PERMISSION_KEY = "project.test_case.create" as const;
export const PRODUCT_TEST_CASE_EDIT_PERMISSION_KEY = "project.test_case.edit" as const;
export const PRODUCT_TEST_CASE_DELETE_PERMISSION_KEY = "project.test_case.delete" as const;
export const PRODUCT_TEST_CASE_EXPORT_PERMISSION_KEY = "project.test_case.export" as const;
/** 产品侧用例库 / 用例库模块树管理 */
export const PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY = "project.test_case_repository.manage" as const;
/** 产品侧库内用例模块树管理 */
export const PRODUCT_TEST_CASE_MODULE_MANAGE_PERMISSION_KEY = "project.test_case_module.manage" as const;
/** 产品侧用例评审权限 */
export const PRODUCT_CASE_REVIEW_VIEW_PERMISSION_KEY = "project.case_review.view" as const;
export const PRODUCT_CASE_REVIEW_CREATE_PERMISSION_KEY = "project.case_review.create" as const;
export const PRODUCT_CASE_REVIEW_EDIT_PERMISSION_KEY = "project.case_review.edit" as const;
export const PRODUCT_CASE_REVIEW_DELETE_PERMISSION_KEY = "project.case_review.delete" as const;
