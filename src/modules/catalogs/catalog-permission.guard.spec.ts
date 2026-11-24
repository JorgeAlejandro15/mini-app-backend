import { ExecutionContext } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { PermissionPayload } from '../payments/permission.types';
import { PermissionService } from '../payments/permission.service';
import { CatalogPermissionGuard } from './catalog-permission.guard';

const payload = {
  sub: 'order-1',
  jti: 'order-1',
  productId: 'catalog-30d',
  iat: 1,
  exp: 2,
  iss: 'qvatools',
  aud: 'qvatools-permission',
  grants: [
    {
      type: 'catalog:publish',
      expiresAt: '2026-11-30T12:00:00.000Z',
      days: 30,
    },
  ],
} as PermissionPayload;

const contextWithRequest = (request: object): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

const contextWithHeaders = (
  headers: Record<string, string>,
): ExecutionContext => contextWithRequest({ headers });

describe('CatalogPermissionGuard', () => {
  const permissions = {
    requireGrant: jest.fn(),
  } as unknown as PermissionService;
  const guard = new CatalogPermissionGuard(permissions);
  const requireGrant = (permissions as unknown as { requireGrant: jest.Mock })
    .requireGrant;

  beforeEach(() => {
    jest.resetAllMocks();
    requireGrant.mockReturnValue(payload);
  });

  it('sin Authorization lanza PERMISSION_REQUIRED', async () => {
    await expect(
      guard.canActivate(contextWithHeaders({})),
    ).rejects.toMatchObject({ code: 'PERMISSION_REQUIRED' });
  });

  it('con Authorization mal formada lanza PERMISSION_REQUIRED', async () => {
    await expect(
      guard.canActivate(contextWithHeaders({ authorization: 'Token abc' })),
    ).rejects.toMatchObject({ code: 'PERMISSION_REQUIRED' });
  });

  it('adjunta el payload cuando el grant catalog:publish es válido', async () => {
    const request: {
      headers: Record<string, string>;
      permission?: PermissionPayload;
    } = {
      headers: { authorization: 'Bearer token' },
    };

    await expect(guard.canActivate(contextWithRequest(request))).resolves.toBe(
      true,
    );
    expect(request.permission?.jti).toBe('order-1');
    expect(requireGrant).toHaveBeenCalledWith('token', 'catalog:publish');
  });

  it('propaga PERMISSION_EXPIRED si el grant venció aunque el JWT siga vigente', async () => {
    requireGrant.mockImplementation(() => {
      throw new AppError('PERMISSION_EXPIRED');
    });

    await expect(
      guard.canActivate(contextWithHeaders({ authorization: 'Bearer token' })),
    ).rejects.toMatchObject({ code: 'PERMISSION_EXPIRED' });
  });
});
