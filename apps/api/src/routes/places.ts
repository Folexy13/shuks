import { Router } from 'express';
import { z } from 'zod';
import { PlacesAutocompleteQuerySchema, SavedPlaceLabelSchema } from '@shuks/shared';
import { autocompletePlaces } from '../lib/providers.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/security.js';

export const placesRouter = Router();

// API-8: GET /api/v1/places/autocomplete
placesRouter.get('/autocomplete', requireAuth, async (req, res, next) => {
  try {
    const query = PlacesAutocompleteQuerySchema.parse(req.query);
    const [suggestions, saved] = await Promise.all([
      autocompletePlaces(query.q, query.lat, query.lng),
      prisma.savedPlace.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    res.json({
      suggestions,
      savedPlaces: saved.map((s) => ({
        id: s.id,
        label: s.label,
        customName: s.customName,
        address: s.address,
        lat: s.lat,
        lng: s.lng,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const SavePlaceBodySchema = z
  .object({
    label: SavedPlaceLabelSchema,
    customName: z.string().trim().max(60).optional(),
    address: z.string().trim().min(2).max(240),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

placesRouter.post('/saved', requireAuth, async (req, res, next) => {
  try {
    const body = SavePlaceBodySchema.parse(req.body);
    const existing = await prisma.savedPlace.findFirst({
      where: { userId: req.user!.id, label: body.label },
    });

    const saved = existing
      ? await prisma.savedPlace.update({
          where: { id: existing.id },
          data: {
            customName: body.customName,
            address: body.address,
            lat: body.lat,
            lng: body.lng,
          },
        })
      : await prisma.savedPlace.create({
          data: {
            userId: req.user!.id,
            label: body.label,
            customName: body.customName,
            address: body.address,
            lat: body.lat,
            lng: body.lng,
          },
        });

    res.status(201).json({ savedPlace: saved });
  } catch (err) {
    next(err);
  }
});
