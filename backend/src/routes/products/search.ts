import { Router, Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { SearchService } from '../../services/domain/product/SearchService';
import { asyncHandler } from '../../utils/system/route-helpers';

const router = Router();
const searchService = new SearchService();

/**
 * GET /api/products/search?q=...
 * Searches the web for product and retailer pages using Tavily.
 */
router.get('/', asyncHandler(async (req: AuthRequest, res: Response) => {
  const { q } = req.query;

  if (!q || typeof q !== 'string' || !q.trim()) {
    res.status(400).json({ error: 'Search query (q) is required' });
    return;
  }

  if (q.trim().length > 200) {
    res.status(400).json({ error: 'Search query must be 200 characters or fewer' });
    return;
  }

  const results = await searchService.search(q.trim());
  res.json(results);
}, 'Product | Search', 'Products', 'Failed to perform product search'));

export default router;
