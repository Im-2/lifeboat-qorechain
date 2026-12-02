declare module "*.md?doc" {
  const doc: {
    title: string;
    segments: { html?: string; live?: string }[];
    toc: { id: string; text: string; level: 2 | 3 }[];
  };
  export default doc;
}
