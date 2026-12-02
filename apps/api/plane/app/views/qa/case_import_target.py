"""Excel 导入用例时逐行决定导入到哪个用例库、落到哪个模块（2026-12-02）。

导入模板里「所属产品」「所属测试库」两列（解析后是 product / repository 键）：

- 两列都空：导入到当前库（请求里的 repository_id）。
- 只填所属测试库：当前库所在产品下的同名库。
- 填了所属产品（产品名称或产品标识）：该产品下「所属测试库」指定的库，此时测试库必填。
- 当前库是模板库：这两列必须留空（模板库不属于任何产品）。

目标库要有用例导入权限，口径与当前库相同（case_scope.repository_permission_error）。

请求里的 module_id 是「模块列留空的行」的默认模块：只对导入到当前库的行生效，必须是当前库的模块。
"""

from plane.app.views.qa.case_scope import CASE_IMPORT, TEMPLATE_MANAGE, repository_permission_error
from plane.db.models import CaseModule, Product, TestCaseRepository


def cell_text(value):
    """Excel 单元格转成去空白的字符串；空单元格返回空串。"""
    if value is None:
        return ""
    return str(value).strip()


def default_module_for(repository, module_id):
    """校验默认模块属于当前库；没传返回 (None, None)，不合法返回 (None, 错误信息)。"""
    if not module_id:
        return None, None
    module = CaseModule.objects.filter(id=module_id, repository_id=repository.id, deleted_at__isnull=True).first()
    if module is None:
        return None, "默认模块不存在或不属于当前用例库"
    return module, None


class CaseImportTargetResolver:
    def __init__(self, request, slug, base_repository):
        self.request = request
        self.slug = slug
        self.base = base_repository
        self._cache = {}

    def resolve(self, data):
        """返回 (目标库, 错误信息)；能导入时错误信息为 None。"""
        product_text = cell_text(data.get("product"))
        repository_text = cell_text(data.get("repository"))
        if not product_text and not repository_text:
            return self.base, None
        key = (product_text, repository_text)
        if key not in self._cache:
            self._cache[key] = self._resolve(product_text, repository_text)
        return self._cache[key]

    def _resolve(self, product_text, repository_text):
        if self.base.is_template or not self.base.product_id:
            return None, "模板库导入时「所属产品」「所属测试库」须留空"
        if product_text:
            products = Product.objects.filter(workspace__slug=self.slug, deleted_at__isnull=True)
            # 名称、标识各自在工作区内唯一；先认名称再认标识
            product = products.filter(name=product_text).first() or products.filter(
                identifier__iexact=product_text
            ).first()
            if product is None:
                return None, f"所属产品不存在：{product_text}"
            if not repository_text:
                return None, "填了所属产品时，所属测试库不能为空"
        else:
            product = self.base.product

        # 库名在产品内不唯一，重名时让用户改名，不猜
        repositories = list(
            TestCaseRepository.objects.filter(
                name=repository_text,
                workspace__slug=self.slug,
                product_id=product.id,
                is_template=False,
                deleted_at__isnull=True,
            ).select_related("product", "product_category")[:2]
        )
        if not repositories:
            return None, f"「{product.name}」下没有测试库：{repository_text}"
        if len(repositories) > 1:
            return None, f"「{product.name}」下有多个名为「{repository_text}」的测试库"
        repository = repositories[0]
        if repository.id != self.base.id:
            error = repository_permission_error(
                self.request, self.slug, {str(repository.id)}, keys=CASE_IMPORT, template_keys=TEMPLATE_MANAGE
            )
            if error is not None:
                return None, f"没有「{product.name} / {repository.name}」的用例导入权限"
        return repository, None


def repository_label(repository):
    """校验结果里「导入到」一列的文字：产品 / 测试库（模板库只有库名）。"""
    if repository.product_id and repository.product:
        return f"{repository.product.name} / {repository.name}"
    return repository.name
