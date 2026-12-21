// Admin building blocks. Rules for when to use each: docs/admin-ui.md.
export {
  AdminPage,
  ADMIN_PAGE_WIDTHS,
  type AdminPageProps,
  type AdminPageWidth,
} from "./AdminPage";
export { ActionBar, type ActionBarProps } from "./ActionBar";
export {
  AdminDialog,
  AdminDialogClose,
  type AdminDialogProps,
} from "./AdminDialog";
export {
  PanelOrSheet,
  type PanelOrSheetProps,
  type PanelOrSheetContext,
} from "./PanelOrSheet";
export {
  MobileCard,
  MobileCardSkeleton,
  CardGroup,
  groupRows,
  type MobileCardProps,
  type CardGroupProps,
} from "./MobileCard";
export { AdminSection, type AdminSectionProps } from "./AdminSection";
export {
  FormField,
  FieldError,
  FormError,
  type FormFieldProps,
} from "./FormField";
export {
  ChoiceGroup,
  type ChoiceGroupProps,
  type ChoiceOption,
} from "./ChoiceGroup";
export { ToggleRow, ToggleList, type ToggleRowProps } from "./ToggleRow";
export {
  StatusBadge,
  ToneBadge,
  STATUS_META,
  type StatusKey,
  type Tone,
} from "./StatusBadge";
export { EmptyState, ErrorState, SectionSkeleton } from "./States";
export {
  DataTable,
  DataRow,
  DataCell,
  type DataColumn,
  type DataTableProps,
} from "./DataTable";
export {
  ConfirmDialog,
  DangerButton,
  type ConfirmDialogProps,
} from "./ConfirmDialog";
export {
  SaveBar,
  SubmitButton,
  type SaveBarProps,
  type SubmitButtonProps,
} from "./SaveBar";
export { Notice, type NoticeTone } from "./Notice";
export { ADMIN_SPACE, FieldRow, PageSplit } from "./layout";
