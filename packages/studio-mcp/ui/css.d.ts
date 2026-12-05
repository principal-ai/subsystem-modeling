/** Stylesheets imported `with { type: "text" }` arrive as their source text. */
declare module "*.css" {
  const css: string;
  export default css;
}
