export interface PublicDepartment {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  doctorCount?: number;
}

export interface PublicDoctor {
  id: string;
  name: string;
  profileImage: string | null;
  department: {
    id: string;
    name: string;
    slug: string;
  };
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area: string | null;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verifiedBadge: boolean;
  createdAt: string;
}

export interface PublicClinicDoctor {
  id: string;
  name: string;
  specialization: string;
  experienceYears: number;
  consultationFee: number;
  profileImage: string | null;
}

export interface PublicClinicDepartment {
  id: string;
  name: string;
  slug: string;
}

export interface PublicClinic {
  name: string;
  address: string;
  city: string;
  area: string | null;
  departments: PublicClinicDepartment[];
  doctors: PublicClinicDoctor[];
}
