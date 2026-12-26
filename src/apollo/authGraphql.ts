import { gql } from '@apollo/client'

const USER_FIELDS = gql`
  fragment UserFields on User {
    id
    username
    name
    createdAt
    role
    isInstanceAdmin
    disabledAt
  }
`

/** 当前登录用户。 */
export const ME_QUERY = gql`
  ${USER_FIELDS}
  query Me {
    me {
      ...UserFields
    }
  }
`

/** 当前工作区成员列表（负责人下拉）。 */
export const USERS_QUERY = gql`
  ${USER_FIELDS}
  query Users {
    users {
      ...UserFields
    }
  }
`

/** 注册并自动登录。 */
export const REGISTER_MUTATION = gql`
  ${USER_FIELDS}
  mutation Register($input: RegisterInput!) {
    register(input: $input) {
      user {
        ...UserFields
      }
    }
  }
`

/** 用户名 + 密码登录。 */
export const LOGIN_MUTATION = gql`
  ${USER_FIELDS}
  mutation Login($input: LoginInput!) {
    login(input: $input) {
      user {
        ...UserFields
      }
    }
  }
`

/** 退出登录。 */
export const LOGOUT_MUTATION = gql`
  mutation Logout {
    logout
  }
`
