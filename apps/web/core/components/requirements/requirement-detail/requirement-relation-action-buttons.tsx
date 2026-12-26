/**
 * 需求详情关联区的快捷操作条：同一条分段边框里以清晰文字放
 * 「拆分 / 关联工作项 / 关联用例 / 关联客户需求 / 需求澄清 / 关联文档 / 上传附件」。
 * 每一段都按传没传回调决定出不出现；一段都没有就整条不渲染。
 */
import { useDropzone } from "react-dropzone";
import { useTranslation } from "@plane/i18n";
import { CustomMenu } from "@plane/ui";
import { IssueDetailWidgetButton } from "@/components/issues/issue-detail-widgets/widget-button";
import type { TRequirementAttachmentUploads } from "./use-requirement-attachment-uploads";

const WIDGET_GROUP_LAYOUT =
  "inline-flex w-fit max-w-full flex-wrap items-stretch self-start divide-x divide-subtle overflow-hidden rounded-md border border-subtle bg-layer-1 shadow-raised-100";
const WIDGET_GROUP_SEGMENT = "flex min-w-0 shrink-0 items-stretch";
const WIDGET_GROUP_MENU_CLASS = "relative !w-auto min-w-0 text-left !max-w-none";
const WIDGET_GROUP_TRIGGER_CLASS =
  "inline-flex h-7.5 w-auto min-w-0 items-center justify-center gap-1 rounded-none !border-0 !bg-transparent px-3 text-12 font-medium whitespace-nowrap text-secondary !shadow-none hover:bg-layer-2-hover hover:text-primary";

type TIssueProjectOption = { id: string; name: string };

type TProps = {
  /** 拆分 / 关联工作项：不传就没有这两段（没有关联权限，或库条目这类没有工作项的地方） */
  onSplit?: (projectId?: string) => void;
  onLinkIssue?: (projectId?: string) => void;
  onLinkTestCase?: () => void;
  /** 关联客户需求：与关联工作项一样落到具体项目（客户需求是项目里的） */
  onLinkCustomerRequirement?: (projectId?: string) => void;
  /** 需求澄清：打开关联需求澄清弹窗（弹窗内支持直接新建） */
  onLinkClarification?: () => void;
  /** 关联文档：落到具体项目的项目文档 */
  onLinkDocument?: (projectId?: string) => void;
  /**
   * 产品侧拆分/关联工作项要落到具体项目。多于一个时按钮展开项目菜单；
   * 不传（项目侧）则直接回调。
   */
  issueProjects?: TIssueProjectOption[];
  /** 上传附件：传了才有这一段（内容可编辑时）。选完文件直接交给它的 onDrop */
  attachmentUploads?: TRequirementAttachmentUploads;
};

/**
 * 操作条上的「上传附件」：自己开一个只点选、不接拖放的 dropzone（拖放区在附件列表上），
 * 上传状态与附件区共用同一份。照工作项的 IssueAttachmentActionButton 做的。
 */
const AttachmentUploadAction = ({ uploads }: { uploads: TRequirementAttachmentUploads }) => {
  const { t } = useTranslation();
  const label = t("requirement_detail.attachments.upload");
  const { getRootProps, getInputProps } = useDropzone({
    onDrop: uploads.onDrop,
    maxSize: uploads.maxFileSize,
    multiple: true,
    noDrag: true,
  });

  return (
    <button type="button" {...getRootProps({ className: WIDGET_GROUP_TRIGGER_CLASS })}>
      <input {...getInputProps()} />
      <span>{label}</span>
    </button>
  );
};

const IssueProjectAction = ({
  projects,
  title,
  onPick,
}: {
  projects?: TIssueProjectOption[];
  title: string;
  onPick: (projectId?: string) => void;
}) => {
  const { t } = useTranslation();
  const isMenu = Boolean(projects && projects.length > 1);
  const button = (
    <IssueDetailWidgetButton
      title={title}
      showLabel
      showMenuChevron={isMenu}
      variant="ghost"
      className={isMenu ? undefined : WIDGET_GROUP_TRIGGER_CLASS}
      asContentOnly={isMenu}
      onClick={isMenu ? undefined : () => onPick(projects?.length === 1 ? projects[0].id : undefined)}
    />
  );

  if (isMenu) {
    return (
      <CustomMenu
        className={WIDGET_GROUP_MENU_CLASS}
        customButton={button}
        customButtonClassName={WIDGET_GROUP_TRIGGER_CLASS}
        placement="bottom-start"
        closeOnSelect
        maxHeight="md"
      >
        <div className="px-2 py-1 text-caption-sm-regular text-tertiary">
          {t("project_requirements.issues.pick_project")}
        </div>
        {projects?.map((project) => (
          <CustomMenu.MenuItem key={project.id} onClick={() => onPick(project.id)}>
            {project.name}
          </CustomMenu.MenuItem>
        ))}
      </CustomMenu>
    );
  }

  return button;
};

export const RequirementRelationActionButtons = (props: TProps) => {
  const {
    onSplit,
    onLinkIssue,
    onLinkTestCase,
    onLinkCustomerRequirement,
    onLinkClarification,
    onLinkDocument,
    issueProjects,
    attachmentUploads,
  } = props;
  const { t } = useTranslation();
  const splitLabel = t("project_requirements.issues.split");
  const linkIssueLabel = t("project_requirements.issues.link_existing");
  const linkCaseLabel = t("requirement_detail.test_cases.link_existing");
  const hasIssueActions = Boolean(
    onSplit ||
      onLinkIssue ||
      onLinkTestCase ||
      onLinkCustomerRequirement ||
      onLinkClarification ||
      onLinkDocument
  );
  if (!hasIssueActions && !attachmentUploads) return null;

  return (
    <div className={WIDGET_GROUP_LAYOUT} role="group" aria-label={t("project_requirements.relations_toolbar")}>
      {onSplit && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <IssueProjectAction projects={issueProjects} title={splitLabel} onPick={onSplit} />
        </div>
      )}
      {onLinkIssue && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <IssueProjectAction projects={issueProjects} title={linkIssueLabel} onPick={onLinkIssue} />
        </div>
      )}
      {onLinkTestCase && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <button type="button" className={WIDGET_GROUP_TRIGGER_CLASS} onClick={onLinkTestCase}>
            {linkCaseLabel}
          </button>
        </div>
      )}
      {onLinkCustomerRequirement && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <IssueProjectAction projects={issueProjects} title="关联客户需求" onPick={onLinkCustomerRequirement} />
        </div>
      )}
      {onLinkClarification && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <button type="button" className={WIDGET_GROUP_TRIGGER_CLASS} onClick={onLinkClarification}>
            需求澄清
          </button>
        </div>
      )}
      {onLinkDocument && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <IssueProjectAction projects={issueProjects} title={t("project_page.actions.link")} onPick={onLinkDocument} />
        </div>
      )}
      {attachmentUploads && (
        <div className={WIDGET_GROUP_SEGMENT}>
          <AttachmentUploadAction uploads={attachmentUploads} />
        </div>
      )}
    </div>
  );
};
