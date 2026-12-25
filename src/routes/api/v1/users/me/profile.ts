import { createFileRoute } from '@tanstack/react-router'
import { query } from '../../../../../lib/mysql.server'
import { requireCbsUser } from '../../../../../lib/cbs-api.functions'

type UserProfileRow = {
  id: string
  organization_id: string
  user_code: string
  full_name: string
  email: string | null
  status: string
}

export const Route = createFileRoute(
  '/api/v1/users/me/profile'
)({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          // 1. Authenticate the CBS access token.
          const authUser = await requireCbsUser(request)

          // 2. Retrieve the authenticated user's profile.
          const users = await query<UserProfileRow>(
            `
            SELECT
              id,
              organization_id,
              user_code,
              full_name,
              email,
              status
            FROM users
            WHERE id = ?
              AND status = 'ACTIVE'
            LIMIT 1
            `,
            [authUser.userId]
          )

          if (!users || users.length === 0) {
            return Response.json(
              {
                success: false,
                message: 'Active user not found.'
              },
              { status: 404 }
            )
          }

          const user = users[0]

          // 3. Return verified user identity.
          return Response.json({
            success: true,
            user: {
              userId: user.id,
              organizationId: user.organization_id,
              userCode: user.user_code,
              fullName: user.full_name,
              email: user.email,
              status: user.status
            }
          }, {
            headers: {
              'Cache-Control': 'no-store'
            }
          })

        } catch (error: any) {
          console.error(
            'Get user profile error:',
            error
          )

          const status =
            error?.status || error?.statusCode || 500

          return Response.json(
            {
              success: false,
              message:
                status === 401 || status === 403
                  ? 'Invalid or expired session.'
                  : 'Unable to retrieve user profile.'
            },
            { status }
          )
        }
      }
    }
  }
})