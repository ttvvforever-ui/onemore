export type ItemKind = "note" | "link";

export type Subject = {
  id: string;
  name: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type LibraryItem = {
  id: string;
  subjectId: string;
  subjectName: string;
  title: string;
  kind: ItemKind;
  body: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type LibrarySnapshot = {
  subjects: Subject[];
  items: LibraryItem[];
  truncated: boolean;
};

export type ItemInput = {
  subjectId: string;
  title: string;
  kind: ItemKind;
  body: string;
  tags: string[];
};

export type ViewerInfo = {
  name: string;
  kind: "person" | "key";
};
