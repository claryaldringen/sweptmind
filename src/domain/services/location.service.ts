import type { Location, CreateLocationInput, UpdateLocationInput } from "../entities/location";
import type { ILocationRepository } from "../repositories/location.repository";

/** Coordinates closer than this (~10 m) are the same place. */
const SAME_PLACE_TOLERANCE_DEG = 0.0001;

export class LocationService {
  constructor(private readonly locationRepo: ILocationRepository) {}

  async getByUser(userId: string): Promise<Location[]> {
    return this.locationRepo.findByUser(userId);
  }

  async getById(id: string, userId: string): Promise<Location | undefined> {
    return this.locationRepo.findById(id, userId);
  }

  async create(userId: string, input: CreateLocationInput): Promise<Location> {
    // Picking the same place twice reuses it. Same name at different coordinates (e.g. two
    // places saved as "My location") is a different place and gets its own row – reusing the
    // old one would silently attach the old coordinates.
    const locations = await this.locationRepo.findByUser(userId);
    const existing = locations.find(
      (location) =>
        location.name === input.name &&
        Math.abs(location.latitude - input.latitude) <= SAME_PLACE_TOLERANCE_DEG &&
        Math.abs(location.longitude - input.longitude) <= SAME_PLACE_TOLERANCE_DEG,
    );
    if (existing) return existing;

    return this.locationRepo.create({
      ...(input.id ? { id: input.id } : {}),
      userId,
      name: input.name,
      latitude: input.latitude,
      longitude: input.longitude,
      radius: input.radius ?? 5,
      address: input.address ?? null,
    });
  }

  async update(id: string, userId: string, input: UpdateLocationInput): Promise<Location> {
    const updates: Partial<Location> = {};
    if (input.name != null) updates.name = input.name;
    if (input.latitude != null) updates.latitude = input.latitude;
    if (input.longitude != null) updates.longitude = input.longitude;
    if (input.radius != null) updates.radius = input.radius;
    if (input.address !== undefined) updates.address = input.address ?? null;
    return this.locationRepo.update(id, userId, updates);
  }

  async delete(id: string, userId: string): Promise<boolean> {
    await this.locationRepo.delete(id, userId);
    return true;
  }
}
