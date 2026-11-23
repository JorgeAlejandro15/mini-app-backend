import { AppLogger } from '../logging/app-logger.service';
import { RequestContextService } from '../logging/request-context.service';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { ErrorResponseFactory } from './error-response.factory';

describe('AllExceptionsFilter', () => {
  it('responds with the safe error body and trace headers', () => {
    const context = new RequestContextService();
    const event = jest.fn();
    const logger = { event } as unknown as AppLogger;
    const filter = new AllExceptionsFilter(
      new ErrorResponseFactory(),
      context,
      logger,
    );
    const response = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn(),
      json: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({ getResponse: () => response }),
    };

    let errorCode: string | undefined;
    context.run(
      { requestId: 'req-1', method: 'GET', route: '/api/x', startedAt: 1 },
      () => {
        filter.catch(new Error('secret://value'), host as never);
        errorCode = context.get()?.errorCode;
      },
    );

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.setHeader).toHaveBeenCalledWith('x-request-id', 'req-1');
    expect(response.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'no-store',
    );
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INTERNAL_ERROR', requestId: 'req-1' }),
    );
    expect(errorCode).toBe('INTERNAL_ERROR');
    expect(event).toHaveBeenCalledWith(
      'error',
      'http.error',
      expect.objectContaining({ errorCode: 'INTERNAL_ERROR' }),
      'HTTP',
    );
    const calls = response.json.mock.calls as unknown[][];
    const sent = calls[0][0];
    expect(JSON.stringify(sent)).not.toContain('secret://');
  });
});
