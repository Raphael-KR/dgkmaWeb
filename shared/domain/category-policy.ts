export function isPostCategoryName(name: string): boolean {
  return name.trim() === name && name !== "" && name.toLowerCase() !== "all";
}

export type SelectablePostCategory = {
  name: string;
  isActive?: boolean | null;
};

export function isSelectablePostCategory(
  category: SelectablePostCategory | null | undefined,
): boolean {
  return category?.isActive === true && isPostCategoryName(category.name);
}

export const isNoticeCategory = (name: string) => name === "obituary" || name === "celebration";

export function isRegularPostCategory(
  category: SelectablePostCategory | null | undefined,
): boolean {
  return category != null && isSelectablePostCategory(category) && !isNoticeCategory(category.name);
}
