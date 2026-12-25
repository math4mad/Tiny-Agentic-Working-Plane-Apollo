/** apollo-upload-client 20 只带 JSDoc 类型，这里声明本项目用到的终止 link。 */
declare module 'apollo-upload-client/UploadHttpLink.mjs' {
  import type { ApolloLink } from '@apollo/client'

  interface UploadHttpLinkOptions {
    uri?: string
    headers?: Record<string, string>
    fetchOptions?: RequestInit
    credentials?: RequestCredentials
    useGETForQueries?: boolean
    [key: string]: unknown
  }

  export default class UploadHttpLink extends ApolloLink {
    constructor(options?: UploadHttpLinkOptions)
  }
}
