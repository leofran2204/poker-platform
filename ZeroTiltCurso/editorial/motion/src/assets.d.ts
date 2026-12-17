// Imagens importadas pelo webpack do Remotion (ex.: a logomarca em Frontend-Web/public/brand): viram URL.
declare module "*.svg" {
  const src: string;
  export default src;
}
