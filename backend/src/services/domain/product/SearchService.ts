import axios from 'axios';
import { RetailerQueryService } from '../retailer/RetailerQueryService';
import { systemService } from '../system';
import { logger } from '../../../utils/system/logger';

export interface SearchResult {
  title: string;
  url: string;
  content: string;
  domain: string;
  isSupported: boolean;
}

export class SearchService {
  private retailerQueryService = new RetailerQueryService();

  /**
   * Search the configured SearXNG instance. The endpoint and enabled flag
   * are read from Admin > System Settings, so no paid search API is required.
   */
  async search(query: string): Promise<SearchResult[]> {
    const [enabled, configuredUrl] = await Promise.all([
      systemService.getSetting('searxng_enabled'),
      systemService.getSetting('searxng_url')
    ]);

    if (enabled !== 'true') {
      throw new Error('SearXNG search is disabled. Enable it in Admin > System Settings.');
    }

    if (!configuredUrl?.trim()) {
      throw new Error('SearXNG URL is missing. Configure it in Admin > System Settings.');
    }

    let endpoint: string;
    try {
      const parsed = new URL(configuredUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('URL must use HTTP or HTTPS');
      }
      parsed.pathname = parsed.pathname.replace(/\\/+$/, '');
      if (!parsed.pathname.endsWith('/search')) {
        parsed.pathname = `${parsed.pathname}/search`.replace(/^\\/search$/, '/search');
      }
      parsed.search = '';
      parsed.hash = '';
      endpoint = parsed.toString();
    } catch (error: any) {
      throw new Error(`Invalid SearXNG URL: ${error?.message || 'check the configured URL'}`);
    }

    try {
      const response = await axios.get(endpoint, {
        params: { q: query.trim(), format: 'json' },
        headers: { Accept: 'application/json' },
        timeout: 15000
      });

      const rawResults = response.data?.results;
      if (!Array.isArray(rawResults)) {
        throw new Error('SearXNG returned an unexpected response. Ensure JSON format is enabled in its settings.yml.');
      }

      const results = await this.processResults(rawResults);
      logger.info(`SearchService | SearXNG returned ${rawResults.length} results; kept ${results.length}`, 'Product');
      return results;
    } catch (error: any) {
      const status = error?.response?.status;
      const detail = error?.response?.data?.detail || error?.response?.data?.error || error?.message || 'Unknown SearXNG error';
      logger.error(`SearchService | SearXNG query failed${status ? ` (HTTP ${status})` : ''}: ${detail}`, 'Product', error);
      throw new Error(`SearXNG product search failed${status ? ` (HTTP ${status})` : ''}: ${detail}`);
    }
  }

  private async processResults(rawResults: any[]): Promise<SearchResult[]> {
    const processedResults: SearchResult[] = [];

    for (const result of rawResults) {
      if (!result || typeof result.url !== 'string') continue;

      let urlObj: URL;
      try {
        urlObj = new URL(result.url);
        if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') continue;
      } catch {
        continue;
      }

      const domain = urlObj.hostname.replace(/^www\\./, '');
      let isSupported = false;

      try {
        const config = await this.retailerQueryService.getRetailerForUrl(result.url);
        isSupported = !!config;
      } catch (error: any) {
        logger.error(`SearchService | Retailer lookup failed for ${domain}: ${error?.message || 'unknown error'}`, 'Product');
      }

      processedResults.push({
        title: result.title || domain,
        url: result.url,
        content: result.content || result.description || '',
        domain,
        isSupported
      });
    }

    return processedResults;
  }
}
