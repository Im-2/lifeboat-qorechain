declare module "*.md?doc" {
  const doc: {
    title: string;
    segments: { html?: string; live?: string }[];
    toc: { id: string; text: string; level: 2 | 3 }[];
  };
  export default doc;
}
declare module "*.md?faq" {
  const faq: { q: string; a: string }[];
  export default faq;
}
