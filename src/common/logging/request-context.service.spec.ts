import { RequestContextService } from './request-context.service';

describe('RequestContextService', () => {
  const service = new RequestContextService();

  it('returns undefined outside a request', () => {
    expect(service.get()).toBeUndefined();
  });

  it('propagates the context inside run', () => {
    const context = {
      requestId: 'req-1',
      method: 'GET',
      route: '/api/health',
      startedAt: 123,
    };

    service.run(context, () => {
      expect(service.get()).toEqual(context);
    });

    expect(service.get()).toBeUndefined();
  });
});
