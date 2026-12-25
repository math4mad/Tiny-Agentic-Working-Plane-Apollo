/** graphql-upload 18 只带 JSDoc 类型（要求 allowJs/node16），这里声明本项目用到的导出。 */
declare module 'graphql-upload/GraphQLUpload.mjs' {
  import type { GraphQLScalarType } from 'graphql'
  const GraphQLUpload: GraphQLScalarType
  export default GraphQLUpload
}

declare module 'graphql-upload/processRequest.mjs' {
  import type { IncomingMessage, ServerResponse } from 'node:http'

  interface ProcessRequestOptions {
    maxFieldSize?: number
    maxFileSize?: number
    maxFiles?: number
  }

  export default function processRequest(
    request: IncomingMessage,
    response: ServerResponse,
    options?: ProcessRequestOptions,
  ): Promise<Record<string, unknown> | Array<Record<string, unknown>>>
}
