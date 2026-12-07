// Vite `?raw` imports (fixtures, wrangler.toml) load a file as a string in tests.
declare module '*?raw' {
  const content: string;
  export default content;
}
