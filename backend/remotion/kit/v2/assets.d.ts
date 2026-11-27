/* 字体等文件资源：webpack（asset/resource）与 esbuild（file loader）都把它们打包成文件，默认导出为地址。 */
declare module '*.woff2' {
  const url: string
  export default url
}
