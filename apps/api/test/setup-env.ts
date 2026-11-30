process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://school_app:app_dev_pw@localhost:5432/school_saas_test';
process.env.DATABASE_OWNER_URL = 'postgres://school_owner:owner_dev_pw@localhost:5432/school_saas_test';
process.env.STORAGE_DIR = '/tmp/school-saas-test-storage';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret-test-secret-0123456789';
process.env.ENCRYPTION_MASTER_KEY = process.env.ENCRYPTION_MASTER_KEY || Buffer.alloc(32, 7).toString('base64');
