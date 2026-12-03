/**
 * Idempotent seed script: upserts the category/subcategory taxonomy (kept in
 * sync with urdu-rent-space/src/lib/categories.ts) and one super-admin user
 * from env. Run with `npm run seed`.
 */

require('dotenv').config();
require('../config/env');
const crypto = require('crypto');
const prisma = require('../config/prisma');
const userService = require('../services/userService');

// Mirrors urdu-rent-space/src/lib/categories.ts + src/lib/i18n.ts (English +
// Urdu names). `icon` stores the lucide-react icon component name.
const categories = [
  {
    id: 'property', name: 'Property', nameUrdu: 'جائیداد', icon: 'Building2', order: 0,
    subcategories: [
      { id: 'apartments', name: 'Apartments', nameUrdu: 'اپارٹمنٹس', icon: 'Building' },
      { id: 'houses', name: 'Houses & Villas', nameUrdu: 'گھر اور ولاز', icon: 'Home' },
      { id: 'commercial', name: 'Commercial Spaces', nameUrdu: 'تجارتی جگہیں', icon: 'Building2' },
      { id: 'events', name: 'Event Spaces', nameUrdu: 'تقریب کی جگہیں', icon: 'PartyPopper' },
      { id: 'farmhouses', name: 'Farmhouses & Vacation', nameUrdu: 'فارم ہاؤسز اور چھٹیوں کے گھر', icon: 'TreePine' },
      { id: 'rooms', name: 'Rooms & Hostels', nameUrdu: 'کمرے اور ہاسٹل', icon: 'BedDouble' }
    ]
  },
  {
    id: 'vehicles', name: 'Vehicles', nameUrdu: 'گاڑیاں', icon: 'Car', order: 1,
    subcategories: [
      { id: 'cars', name: 'Cars', nameUrdu: 'گاڑیاں', icon: 'Car' },
      { id: 'motorcycles', name: 'Motorcycles & Scooters', nameUrdu: 'موٹر سائیکلیں اور سکوٹر', icon: 'Bike' },
      { id: 'bicycles', name: 'Bicycles', nameUrdu: 'سائیکلیں', icon: 'Bike' },
      { id: 'trucks', name: 'Trucks & Loaders', nameUrdu: 'ٹرک اور لوڈر', icon: 'Truck' },
      { id: 'rickshaws', name: 'Rickshaws & Qingqi', nameUrdu: 'رکشے اور چنگچی', icon: 'Car' },
      { id: 'trailers', name: 'Trailers & Heavy Machinery', nameUrdu: 'ٹریلر اور بھاری مشینری', icon: 'TractorIcon' }
    ]
  },
  {
    id: 'clothes', name: 'Clothes', nameUrdu: 'کپڑے', icon: 'Shirt', order: 2,
    subcategories: [
      { id: 'wedding', name: 'Wedding & Formal Wear', nameUrdu: 'شادی اور رسمی لباس', icon: 'Crown' },
      { id: 'designer', name: 'Designer Outfits', nameUrdu: 'ڈیزائنر لباس', icon: 'Gem' },
      { id: 'seasonal', name: 'Seasonal Clothing', nameUrdu: 'موسمی لباس', icon: 'Sparkles' },
      { id: 'costumes', name: 'Costumes & Theme Wear', nameUrdu: 'کاسٹیوم اور تھیم ویئر', icon: 'Shirt' },
      { id: 'accessories', name: 'Accessories', nameUrdu: 'لوازمات', icon: 'Gem' },
      { id: 'maternity', name: 'Maternity & Kids', nameUrdu: 'زچگی اور بچوں کے کپڑے', icon: 'Baby' }
    ]
  },
  {
    id: 'equipment', name: 'Equipment', nameUrdu: 'آلات', icon: 'Wrench', order: 3,
    subcategories: [
      { id: 'farming', name: 'Farming Equipment', nameUrdu: 'زرعی آلات', icon: 'Tractor' },
      { id: 'electronics', name: 'Electronics', nameUrdu: 'الیکٹرانکس', icon: 'Laptop' },
      { id: 'medical', name: 'Medical Equipment', nameUrdu: 'طبی آلات', icon: 'Stethoscope' },
      { id: 'kitchen', name: 'Kitchen & Catering', nameUrdu: 'کچن اور کیٹرنگ', icon: 'UtensilsCrossed' },
      { id: 'sports', name: 'Sports & Fitness', nameUrdu: 'کھیل اور فٹنس', icon: 'Dumbbell' },
      { id: 'gaming', name: 'Gaming Items', nameUrdu: 'گیمنگ آئٹمز', icon: 'Gamepad2' }
    ]
  },
  {
    id: 'services', name: 'Service Providers', nameUrdu: 'خدمت فراہم کنندگان', icon: 'Users', order: 4,
    subcategories: [
      { id: 'skilled', name: 'Skilled Workers', nameUrdu: 'ہنر مند کارکنان', icon: 'Briefcase' },
      { id: 'technical', name: 'Technical Staff', nameUrdu: 'تکنیکی عملہ', icon: 'HardHat' },
      { id: 'eventStaff', name: 'Event Staff', nameUrdu: 'تقریب کا عملہ', icon: 'Calendar' },
      { id: 'agricultural', name: 'Agricultural Labor', nameUrdu: 'زرعی مزدور', icon: 'Tractor' },
      { id: 'domestic', name: 'Domestic Help', nameUrdu: 'گھریلو مدد', icon: 'HeartHandshake' },
      { id: 'drivers', name: 'Drivers', nameUrdu: 'ڈرائیور', icon: 'UserCheck' },
      { id: 'medicalServices', name: 'Medical Services', nameUrdu: 'طبی خدمات', icon: 'Ambulance' },
      { id: 'pilotServices', name: 'Pilot Services', nameUrdu: 'پائلٹ خدمات', icon: 'Plane' }
    ]
  },
  {
    id: 'animals', name: 'Animals', nameUrdu: 'جانور', icon: 'Dog', order: 5,
    subcategories: [
      { id: 'pets', name: 'Pets', nameUrdu: 'پالتو جانور', icon: 'PawPrint' },
      { id: 'working', name: 'Working Animals', nameUrdu: 'کام کرنے والے جانور', icon: 'Dog' },
      { id: 'veterinary', name: 'Veterinary Services', nameUrdu: 'ویٹرنری خدمات', icon: 'Heart' }
    ]
  },
  {
    id: 'boats', name: 'Boats', nameUrdu: 'کشتیاں', icon: 'Ship', order: 6,
    subcategories: [
      { id: 'fishing', name: 'Fishing Boats', nameUrdu: 'ماہی گیری کی کشتیاں', icon: 'Fish' },
      { id: 'ferries', name: 'Passenger Ferries', nameUrdu: 'مسافر فیری', icon: 'Ship' },
      { id: 'recreational', name: 'Recreational Boats', nameUrdu: 'تفریحی کشتیاں', icon: 'Anchor' },
      { id: 'yachts', name: 'Yachts & Speedboats', nameUrdu: 'یاٹ اور سپیڈ بوٹ', icon: 'Sailboat' },
      { id: 'cargo', name: 'Cargo Vessels', nameUrdu: 'کارگو جہاز', icon: 'Ship' },
      { id: 'safety', name: 'Safety Equipment', nameUrdu: 'حفاظتی سامان', icon: 'Heart' }
    ]
  },
  {
    id: 'air', name: 'Air Transport', nameUrdu: 'ہوائی نقل و حمل', icon: 'Plane', order: 7,
    subcategories: [
      { id: 'charter', name: 'Charter Planes', nameUrdu: 'چارٹر طیارے', icon: 'Plane' },
      { id: 'helicopter', name: 'Helicopter Services', nameUrdu: 'ہیلی کاپٹر خدمات', icon: 'Plane' },
      { id: 'ambulance', name: 'Air Ambulance', nameUrdu: 'ایئر ایمبولینس', icon: 'Ambulance' },
      { id: 'cargoAir', name: 'Cargo Aircraft', nameUrdu: 'کارگو ہوائی جہاز', icon: 'Plane' }
    ]
  }
];

const seedCategories = async () => {
  for (const category of categories) {
    const row = await prisma.category.upsert({
      where: { code: category.id },
      update: { name: category.name, nameUrdu: category.nameUrdu, icon: category.icon, order: category.order, active: true },
      create: {
        id: crypto.randomUUID(),
        code: category.id,
        name: category.name,
        nameUrdu: category.nameUrdu,
        icon: category.icon,
        order: category.order,
        active: true
      }
    });

    for (const [index, sub] of category.subcategories.entries()) {
      await prisma.subcategory.upsert({
        where: { categoryId_code: { categoryId: row.id, code: sub.id } },
        update: { name: sub.name, nameUrdu: sub.nameUrdu, icon: sub.icon, order: index, active: true },
        create: {
          id: crypto.randomUUID(),
          categoryId: row.id,
          code: sub.id,
          name: sub.name,
          nameUrdu: sub.nameUrdu,
          icon: sub.icon,
          order: index,
          active: true
        }
      });
    }
  }
  console.log(`Seeded ${categories.length} categories`);
};

const seedAdmin = async () => {
  const email = process.env.SUPER_ADMIN_EMAIL;
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (!email || !phone || !password) {
    console.log('Skipping admin seed: SUPER_ADMIN_EMAIL, ADMIN_PHONE, and SEED_ADMIN_PASSWORD must all be set.');
    return;
  }

  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    console.log(`Admin ${email} already exists; leaving it as-is.`);
    return;
  }

  await prisma.user.create({
    data: {
      id: crypto.randomUUID(),
      fullName: 'Super Admin',
      email,
      phone,
      password: await userService.hashPassword(password),
      role: 'both',
      adminRole: 'superadmin',
      isAdmin: true,
      isSuperAdmin: true,
      status: 'active',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      phoneVerified: true,
      phoneVerifiedAt: new Date()
    }
  });
  console.log(`Created super-admin ${email}`);
};

const seed = async () => {
  await seedCategories();
  await seedAdmin();
};

if (require.main === module) {
  seed()
    .then(() => {
      console.log('Seed complete.');
      return prisma.$disconnect();
    })
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('Seed failed:', error);
      process.exit(1);
    });
}

module.exports = seed;
