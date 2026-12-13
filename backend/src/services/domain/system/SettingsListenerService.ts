
import { Client } from 'pg';
import { logger } from '../../../utils/system/logger';
import {
  configCache,
  regionalMappingCache,
  settingsCache
} from '../../../utils/cache';

export function startSettingsListener() {
  if (process.env.NODE_ENV === 'test') return;

  // Prisma deployments may expose only DATABASE_URL. Prefer the direct URL
  // (required for reliable LISTEN/NOTIFY sessions), but fall back to the
  // application's configured connection so cache invalidation still works
  // when a separate direct URL has not been configured.
  const connectionString =
    process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;

  if (!connectionString) {
    logger.warn(
      'Settings Listener | DATABASE_DIRECT_URL and DATABASE_URL are missing; settings cache will use its TTL',
      'Database'
    );
    return;
  }

  if (!process.env.DATABASE_DIRECT_URL) {
    logger.warn(
      'Settings Listener | DATABASE_DIRECT_URL is missing; falling back to DATABASE_URL',
      'Database'
    );
  }

  let client: Client | null = null;
  let reconnectTimeout: NodeJS.Timeout | null = null;

  async function connectAndListen() {
    const listener = new Client({
      connectionString
    });

    client = listener;

    try {
      await listener.connect();

      logger.info(
        'Settings Listener | Connected using direct database connection',
        'Database'
      );

      await listener.query('LISTEN settings_change');

      let debounceTimeout: NodeJS.Timeout | null = null;
      const pendingPayloads = new Set<string>();

      listener.on('notification', (msg) => {
        if (msg.channel === 'settings_change') {
          pendingPayloads.add(msg.payload || '');

          if (debounceTimeout) {
            clearTimeout(debounceTimeout);
          }

          debounceTimeout = setTimeout(() => {
            const payloads = Array.from(pendingPayloads).join(', ');

            logger.info(
              `Settings Listener | Notifications processed: [${payloads}]. Clearing cache.`,
              'System'
            );

            configCache.invalidate();
            regionalMappingCache.clear();
            settingsCache.clear();

            pendingPayloads.clear();
            debounceTimeout = null;
          }, 250);
        }
      });

      listener.on('error', (err) => {
        logger.error(
          'Settings Listener | Database client error',
          'Database',
          err
        );
        reconnect(listener);
      });

      listener.on('end', () => {
        logger.warn(
          'Settings Listener | Database connection ended',
          'Database'
        );
        reconnect(listener);
      });

    } catch (error) {
      logger.error(
        'Settings Listener | Failed to connect and listen',
        'Database',
        error
      );
      reconnect(listener);
    }
  }

  function reconnect(failedClient: Client) {
    if (client !== failedClient) return;

    client = null;

    failedClient.end().catch(() => {});

    if (reconnectTimeout) return;

    logger.info(
      'Settings Listener | Scheduling reconnection in 5 seconds',
      'Database'
    );

    reconnectTimeout = setTimeout(() => {
      reconnectTimeout = null;
      connectAndListen();
    }, 5000);
  }

  connectAndListen();
}
