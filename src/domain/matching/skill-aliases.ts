/**
 * Industry-agnostic, extensible skill alias dictionary and boundary-safe matcher.
 *
 * Design invariants:
 * - Maps genuine synonyms/abbreviations to one canonical key (e.g. "JS" -> "javascript",
 *   "RN" -> "registered_nurse", "CPA" -> "cpa").
 * - NEVER equates distinct technologies or credentials (e.g. React != Angular,
 *   AWS != GCP, Java != JavaScript, LPN != RN).
 */

export interface SkillAliasEntry {
  canonicalKey: string;
  displayName: string;
  aliases: readonly string[];
}

export const SKILL_ALIAS_DICTIONARY: readonly SkillAliasEntry[] = [
  // Software & Data
  {
    canonicalKey: 'javascript',
    displayName: 'JavaScript',
    aliases: ['javascript', 'js', 'ecmascript'],
  },
  { canonicalKey: 'typescript', displayName: 'TypeScript', aliases: ['typescript', 'ts'] },
  { canonicalKey: 'python', displayName: 'Python', aliases: ['python', 'python3'] },
  { canonicalKey: 'java', displayName: 'Java', aliases: ['java'] },
  { canonicalKey: 'csharp', displayName: 'C#', aliases: ['c#', 'csharp', 'c sharp'] },
  { canonicalKey: 'cpp', displayName: 'C++', aliases: ['c++', 'cpp'] },
  { canonicalKey: 'go', displayName: 'Go', aliases: ['golang', 'go language'] },
  { canonicalKey: 'rust', displayName: 'Rust', aliases: ['rust', 'rustlang'] },
  { canonicalKey: 'sql', displayName: 'SQL', aliases: ['sql', 'structured query language'] },
  { canonicalKey: 'postgresql', displayName: 'PostgreSQL', aliases: ['postgresql', 'postgres'] },
  { canonicalKey: 'mysql', displayName: 'MySQL', aliases: ['mysql'] },
  { canonicalKey: 'sqlite', displayName: 'SQLite', aliases: ['sqlite'] },
  {
    canonicalKey: 'sql_server',
    displayName: 'SQL Server',
    aliases: ['sql server', 'mssql', 't-sql'],
  },
  {
    canonicalKey: 'relational_databases',
    displayName: 'Relational Databases',
    aliases: ['relational database', 'relational databases', 'rdbms'],
  },
  {
    canonicalKey: 'nosql',
    displayName: 'NoSQL Databases',
    aliases: ['nosql', 'nosql database', 'nosql databases'],
  },
  { canonicalKey: 'mongodb', displayName: 'MongoDB', aliases: ['mongodb', 'mongo'] },
  { canonicalKey: 'redis', displayName: 'Redis', aliases: ['redis'] },
  {
    canonicalKey: 'frontend_development',
    displayName: 'Frontend Development',
    aliases: [
      'frontend',
      'front-end',
      'frontend development',
      'front-end development',
      'web ui development',
    ],
  },
  { canonicalKey: 'react', displayName: 'React', aliases: ['react', 'reactjs', 'react.js'] },
  { canonicalKey: 'angular', displayName: 'Angular', aliases: ['angular', 'angularjs'] },
  { canonicalKey: 'vue', displayName: 'Vue.js', aliases: ['vue', 'vuejs', 'vue.js'] },
  { canonicalKey: 'nextjs', displayName: 'Next.js', aliases: ['next.js', 'nextjs'] },
  { canonicalKey: 'svelte', displayName: 'Svelte', aliases: ['svelte', 'sveltekit'] },
  {
    canonicalKey: 'html_css',
    displayName: 'HTML / CSS',
    aliases: ['html', 'html5', 'css', 'css3'],
  },
  {
    canonicalKey: 'tailwind_css',
    displayName: 'Tailwind CSS',
    aliases: ['tailwind', 'tailwindcss', 'tailwind css'],
  },
  {
    canonicalKey: 'backend_development',
    displayName: 'Backend Development',
    aliases: [
      'backend',
      'back-end',
      'backend development',
      'back-end development',
      'server-side development',
    ],
  },
  {
    canonicalKey: 'fullstack_development',
    displayName: 'Full-Stack Development',
    aliases: [
      'full-stack',
      'fullstack',
      'full stack',
      'full-stack development',
      'full stack development',
    ],
  },
  { canonicalKey: 'nodejs', displayName: 'Node.js', aliases: ['node.js', 'nodejs'] },
  { canonicalKey: 'express', displayName: 'Express.js', aliases: ['express.js', 'expressjs'] },
  {
    canonicalKey: 'django',
    displayName: 'Django',
    aliases: ['django', 'django rest framework', 'drf'],
  },
  { canonicalKey: 'fastapi', displayName: 'FastAPI', aliases: ['fastapi'] },
  { canonicalKey: 'flask', displayName: 'Flask', aliases: ['flask'] },
  {
    canonicalKey: 'spring_boot',
    displayName: 'Spring Boot',
    aliases: ['spring boot', 'spring framework'],
  },
  {
    canonicalKey: 'ruby_on_rails',
    displayName: 'Ruby on Rails',
    aliases: ['ruby on rails', 'rails'],
  },
  { canonicalKey: 'aspnet', displayName: 'ASP.NET', aliases: ['asp.net', '.net core', 'dotnet'] },
  {
    canonicalKey: 'ci_cd',
    displayName: 'CI/CD',
    aliases: [
      'ci/cd',
      'ci cd',
      'cicd',
      'continuous integration',
      'continuous deployment',
      'continuous delivery',
    ],
  },
  {
    canonicalKey: 'github_actions',
    displayName: 'GitHub Actions',
    aliases: ['github actions', 'gh actions'],
  },
  {
    canonicalKey: 'gitlab_ci',
    displayName: 'GitLab CI',
    aliases: ['gitlab ci', 'gitlab ci/cd'],
  },
  { canonicalKey: 'jenkins', displayName: 'Jenkins', aliases: ['jenkins'] },
  { canonicalKey: 'circleci', displayName: 'CircleCI', aliases: ['circleci', 'circle ci'] },
  {
    canonicalKey: 'infrastructure_as_code',
    displayName: 'Infrastructure as Code (IaC)',
    aliases: ['infrastructure as code', 'iac'],
  },
  {
    canonicalKey: 'terraform',
    displayName: 'Terraform',
    aliases: ['terraform'],
  },
  {
    canonicalKey: 'aws_cdk',
    displayName: 'AWS CDK',
    aliases: ['aws cdk', 'cdk'],
  },
  {
    canonicalKey: 'pulumi',
    displayName: 'Pulumi',
    aliases: ['pulumi'],
  },
  {
    canonicalKey: 'cloudformation',
    displayName: 'AWS CloudFormation',
    aliases: ['cloudformation', 'aws cloudformation'],
  },
  {
    canonicalKey: 'distributed_systems',
    displayName: 'Distributed Systems',
    aliases: ['distributed systems', 'distributed computing', 'distributed architecture'],
  },
  {
    canonicalKey: 'system_design',
    displayName: 'System Design',
    aliases: ['system design', 'systems design'],
  },
  { canonicalKey: 'devops', displayName: 'DevOps', aliases: ['devops'] },
  {
    canonicalKey: 'containerization',
    displayName: 'Containerization',
    aliases: ['containerization', 'containers'],
  },
  { canonicalKey: 'docker', displayName: 'Docker', aliases: ['docker'] },
  { canonicalKey: 'kubernetes', displayName: 'Kubernetes', aliases: ['kubernetes', 'k8s'] },
  {
    canonicalKey: 'cloud_computing',
    displayName: 'Cloud Computing',
    aliases: ['cloud computing', 'cloud infrastructure', 'cloud platforms', 'cloud architecture'],
  },
  { canonicalKey: 'aws', displayName: 'AWS', aliases: ['aws', 'amazon web services'] },
  {
    canonicalKey: 'gcp',
    displayName: 'Google Cloud (GCP)',
    aliases: ['gcp', 'google cloud', 'google cloud platform'],
  },
  { canonicalKey: 'azure', displayName: 'Microsoft Azure', aliases: ['azure', 'microsoft azure'] },
  {
    canonicalKey: 'version_control',
    displayName: 'Version Control',
    aliases: ['version control', 'source control'],
  },
  { canonicalKey: 'git', displayName: 'Git', aliases: ['git'] },
  {
    canonicalKey: 'automated_testing',
    displayName: 'Automated Testing',
    aliases: [
      'automated testing',
      'test automation',
      'unit testing',
      'end-to-end testing',
      'e2e testing',
    ],
  },
  { canonicalKey: 'playwright', displayName: 'Playwright', aliases: ['playwright'] },
  { canonicalKey: 'cypress', displayName: 'Cypress', aliases: ['cypress'] },
  { canonicalKey: 'jest', displayName: 'Jest', aliases: ['jest'] },
  { canonicalKey: 'vitest', displayName: 'Vitest', aliases: ['vitest'] },
  { canonicalKey: 'pytest', displayName: 'Pytest', aliases: ['pytest'] },
  { canonicalKey: 'selenium', displayName: 'Selenium', aliases: ['selenium'] },
  { canonicalKey: 'graphql', displayName: 'GraphQL', aliases: ['graphql'] },
  {
    canonicalKey: 'rest_api',
    displayName: 'REST APIs',
    aliases: ['rest api', 'rest apis', 'restful apis', 'restful'],
  },
  {
    canonicalKey: 'data_visualization',
    displayName: 'Data Visualization / BI',
    aliases: ['data visualization', 'business intelligence', 'bi tools'],
  },
  { canonicalKey: 'tableau', displayName: 'Tableau', aliases: ['tableau'] },
  { canonicalKey: 'power_bi', displayName: 'Power BI', aliases: ['power bi', 'powerbi'] },
  { canonicalKey: 'looker', displayName: 'Looker', aliases: ['looker'] },
  {
    canonicalKey: 'machine_learning',
    displayName: 'Machine Learning',
    aliases: ['machine learning', 'ml models', 'supervised learning', 'unsupervised learning'],
  },
  {
    canonicalKey: 'deep_learning',
    displayName: 'Deep Learning',
    aliases: ['deep learning', 'neural networks', 'deep neural networks'],
  },
  {
    canonicalKey: 'nlp',
    displayName: 'Natural Language Processing (NLP)',
    aliases: ['nlp', 'natural language processing'],
  },
  {
    canonicalKey: 'computer_vision',
    displayName: 'Computer Vision',
    aliases: ['computer vision', 'opencv'],
  },
  {
    canonicalKey: 'llm',
    displayName: 'Large Language Models (LLMs)',
    aliases: ['llm', 'llms', 'large language model', 'large language models'],
  },
  {
    canonicalKey: 'llm_apis',
    displayName: 'LLM APIs',
    aliases: [
      'llm api',
      'llm apis',
      'openai api',
      'anthropic api',
      'claude api',
      'gemini api',
      'vertex ai',
      'aws bedrock',
    ],
  },
  {
    canonicalKey: 'rag',
    displayName: 'RAG (Retrieval-Augmented Generation)',
    aliases: ['rag', 'retrieval-augmented generation', 'retrieval augmented generation'],
  },
  {
    canonicalKey: 'vector_databases',
    displayName: 'Vector Databases',
    aliases: [
      'vector database',
      'vector databases',
      'vector db',
      'vector dbs',
      'vector store',
      'vector stores',
    ],
  },
  { canonicalKey: 'pinecone', displayName: 'Pinecone', aliases: ['pinecone'] },
  { canonicalKey: 'weaviate', displayName: 'Weaviate', aliases: ['weaviate'] },
  { canonicalKey: 'qdrant', displayName: 'Qdrant', aliases: ['qdrant'] },
  { canonicalKey: 'milvus', displayName: 'Milvus', aliases: ['milvus'] },
  { canonicalKey: 'chroma', displayName: 'ChromaDB', aliases: ['chromadb', 'chroma db'] },
  { canonicalKey: 'faiss', displayName: 'FAISS', aliases: ['faiss'] },
  { canonicalKey: 'pgvector', displayName: 'pgvector', aliases: ['pgvector'] },
  {
    canonicalKey: 'agentic_ai',
    displayName: 'Agentic AI / Orchestration',
    aliases: [
      'agentic ai',
      'agentic systems',
      'agentic workflows',
      'ai agents',
      'autonomous agents',
      'langchain',
      'langgraph',
      'llamaindex',
    ],
  },
  {
    canonicalKey: 'ai_coding_tools',
    displayName: 'AI Coding Tools',
    aliases: [
      'ai coding tools',
      'ai coding assistants',
      'ai-driven coding',
      'claude code',
      'openai codex',
      'github copilot',
      'cursor ide',
    ],
  },
  {
    canonicalKey: 'data_lakes',
    displayName: 'Data Lakes & Warehouses',
    aliases: ['data lake', 'data lakes', 'databricks', 'snowflake', 'delta lake', 'apache iceberg'],
  },
  {
    canonicalKey: 'prompt_engineering',
    displayName: 'Prompt Engineering',
    aliases: ['prompt engineering'],
  },
  { canonicalKey: 'pytorch', displayName: 'PyTorch', aliases: ['pytorch'] },
  { canonicalKey: 'tensorflow', displayName: 'TensorFlow', aliases: ['tensorflow'] },
  { canonicalKey: 'keras', displayName: 'Keras', aliases: ['keras'] },
  { canonicalKey: 'jax', displayName: 'JAX', aliases: ['jax'] },
  {
    canonicalKey: 'hugging_face',
    displayName: 'Hugging Face',
    aliases: ['hugging face', 'huggingface'],
  },
  {
    canonicalKey: 'scikit_learn',
    displayName: 'scikit-learn',
    aliases: ['scikit-learn', 'scikit learn', 'scikit', 'sklearn'],
  },
  { canonicalKey: 'numpy', displayName: 'NumPy', aliases: ['numpy'] },
  { canonicalKey: 'scipy', displayName: 'SciPy', aliases: ['scipy'] },
  { canonicalKey: 'cuda', displayName: 'CUDA', aliases: ['cuda'] },
  { canonicalKey: 'pandas', displayName: 'Pandas', aliases: ['pandas'] },
  { canonicalKey: 'spark', displayName: 'Apache Spark', aliases: ['apache spark', 'pyspark'] },
  {
    canonicalKey: 'algorithms_data_structures',
    displayName: 'Algorithms & Graph Theory',
    aliases: ['graph theory', 'data structures', 'algorithms and data structures'],
  },
  {
    canonicalKey: 'vlsi',
    displayName: 'VLSI / EDA Design Flow',
    aliases: ['vlsi', 'vlsi design', 'vlsi design flow', 'place and route', 'cadence virtuoso'],
  },
  {
    canonicalKey: 'analog_circuit_design',
    displayName: 'Analog Circuit Design & Layout',
    aliases: [
      'analog circuits',
      'analog circuit design',
      'analog layout',
      'ic layout',
      'circuit design',
    ],
  },
  {
    canonicalKey: 'verilog_vhdl',
    displayName: 'Verilog / SystemVerilog / VHDL',
    aliases: ['verilog', 'systemverilog', 'vhdl', 'rtl design', 'fpga'],
  },
  {
    canonicalKey: 'excel',
    displayName: 'Microsoft Excel',
    aliases: ['excel', 'microsoft excel', 'ms excel'],
  },

  // Healthcare & Clinical
  {
    canonicalKey: 'registered_nurse',
    displayName: 'Registered Nurse (RN)',
    aliases: ['registered nurse', 'rn license', 'active rn'],
  },
  {
    canonicalKey: 'ehr',
    displayName: 'Electronic Health Records (EHR)',
    aliases: ['ehr', 'emr', 'electronic health records', 'electronic medical records'],
  },
  {
    canonicalKey: 'epic_ehr',
    displayName: 'Epic EHR',
    aliases: ['epic ehr', 'epic emr', 'epic systems'],
  },
  {
    canonicalKey: 'cerner',
    displayName: 'Cerner / Oracle Health',
    aliases: ['cerner', 'oracle health'],
  },
  {
    canonicalKey: 'hipaa',
    displayName: 'HIPAA Compliance',
    aliases: ['hipaa', 'hipaa compliance'],
  },
  { canonicalKey: 'acls', displayName: 'ACLS', aliases: ['acls', 'advanced cardiac life support'] },
  { canonicalKey: 'bls', displayName: 'BLS', aliases: ['bls', 'basic life support'] },
  {
    canonicalKey: 'patient_triage',
    displayName: 'Patient Triage',
    aliases: ['patient triage', 'triage'],
  },
  {
    canonicalKey: 'icu_care',
    displayName: 'ICU / Critical Care',
    aliases: ['icu', 'intensive care', 'critical care'],
  },

  // Finance & Accounting
  { canonicalKey: 'cpa', displayName: 'CPA', aliases: ['cpa', 'certified public accountant'] },
  { canonicalKey: 'gaap', displayName: 'US GAAP', aliases: ['gaap', 'us gaap'] },
  {
    canonicalKey: 'financial_modeling',
    displayName: 'Financial Modeling',
    aliases: ['financial modeling', 'financial models'],
  },
  {
    canonicalKey: 'accounting_software',
    displayName: 'Accounting Software',
    aliases: ['accounting software', 'bookkeeping software'],
  },
  { canonicalKey: 'quickbooks', displayName: 'QuickBooks', aliases: ['quickbooks'] },
  { canonicalKey: 'sap', displayName: 'SAP', aliases: ['sap', 'sap erp'] },
  { canonicalKey: 'netsuite', displayName: 'NetSuite', aliases: ['netsuite', 'oracle netsuite'] },
  {
    canonicalKey: 'sox_compliance',
    displayName: 'SOX Compliance',
    aliases: ['sox', 'sarbanes-oxley', 'sox compliance'],
  },

  // Operations, Supply Chain & Management
  {
    canonicalKey: 'erp',
    displayName: 'ERP Systems',
    aliases: ['erp', 'erp systems', 'enterprise resource planning'],
  },
  {
    canonicalKey: 'supply_chain',
    displayName: 'Supply Chain Management',
    aliases: ['supply chain', 'supply chain management'],
  },
  {
    canonicalKey: 'lean_six_sigma',
    displayName: 'Lean Six Sigma',
    aliases: ['lean six sigma', 'six sigma', 'lean manufacturing'],
  },
  {
    canonicalKey: 'osha',
    displayName: 'OSHA Safety Compliance',
    aliases: ['osha', 'osha compliance'],
  },
  {
    canonicalKey: 'project_management',
    displayName: 'Project Management',
    aliases: ['project management', 'program management'],
  },
  { canonicalKey: 'pmp', displayName: 'PMP', aliases: ['pmp', 'project management professional'] },
  { canonicalKey: 'agile', displayName: 'Agile / Scrum', aliases: ['agile', 'scrum'] },
  { canonicalKey: 'jira', displayName: 'Jira', aliases: ['jira'] },
  {
    canonicalKey: 'vendor_management',
    displayName: 'Vendor Management',
    aliases: ['vendor management', 'vendor coordination'],
  },

  // Marketing, Sales & Design
  {
    canonicalKey: 'crm',
    displayName: 'CRM Systems',
    aliases: ['crm', 'crm software', 'customer relationship management'],
  },
  { canonicalKey: 'salesforce', displayName: 'Salesforce', aliases: ['salesforce', 'sfdc'] },
  { canonicalKey: 'hubspot', displayName: 'HubSpot', aliases: ['hubspot'] },
  { canonicalKey: 'seo', displayName: 'SEO', aliases: ['seo', 'search engine optimization'] },
  {
    canonicalKey: 'google_analytics',
    displayName: 'Google Analytics',
    aliases: ['google analytics', 'ga4'],
  },
  {
    canonicalKey: 'ui_ux_design',
    displayName: 'UI / UX Design',
    aliases: ['ui/ux', 'ui design', 'ux design', 'product design'],
  },
  { canonicalKey: 'figma', displayName: 'Figma', aliases: ['figma'] },
  { canonicalKey: 'sketch', displayName: 'Sketch', aliases: ['sketch app'] },
  { canonicalKey: 'adobe_xd', displayName: 'Adobe XD', aliases: ['adobe xd'] },
  {
    canonicalKey: 'ux_research',
    displayName: 'UX Research',
    aliases: ['ux research', 'user research'],
  },
];

/**
 * Strictly one-way capability implication taxonomy (Specific Tool -> Broad Capability).
 *
 * Security & accuracy invariants:
 * - Implication is STRICTLY ONE-WAY: `github_actions -> ci_cd` holds, while
 *   `ci_cd -> github_actions` NEVER holds and sibling tools (`github_actions <-> jenkins`,
 *   `react <-> angular`, `aws <-> gcp`) NEVER equate to each other.
 * - `directSkills`: any single verified tool directly evidences the broader capability.
 * - `multiToolGroups`: requires evidence across multiple complementary dimensions
 *   for full support (e.g. Full-Stack requires both frontend AND backend); matching
 *   only one dimension yields honest partial support.
 * - `umbrellaSkills`: single tool gives partial support; 2+ distinct tools give full support.
 */
export interface CapabilityImplicationRule {
  capabilityKey: string;
  directSkills?: readonly string[];
  umbrellaSkills?: readonly string[];
  multiToolGroups?: ReadonlyArray<{ label: string; skills: readonly string[] }>;
}

export const CAPABILITY_IMPLICATION_RULES: readonly CapabilityImplicationRule[] = [
  {
    capabilityKey: 'ci_cd',
    directSkills: ['github_actions', 'gitlab_ci', 'jenkins', 'circleci'],
  },
  {
    capabilityKey: 'frontend_development',
    directSkills: ['react', 'angular', 'vue', 'nextjs', 'svelte', 'html_css', 'tailwind_css'],
  },
  {
    capabilityKey: 'backend_development',
    directSkills: [
      'django',
      'fastapi',
      'flask',
      'spring_boot',
      'nodejs',
      'express',
      'ruby_on_rails',
      'aspnet',
    ],
  },
  {
    capabilityKey: 'fullstack_development',
    multiToolGroups: [
      {
        label: 'frontend',
        skills: ['frontend_development', 'react', 'angular', 'vue', 'nextjs', 'svelte', 'html_css'],
      },
      {
        label: 'backend',
        skills: [
          'backend_development',
          'django',
          'fastapi',
          'flask',
          'spring_boot',
          'nodejs',
          'express',
          'ruby_on_rails',
          'aspnet',
        ],
      },
    ],
  },
  {
    capabilityKey: 'sql',
    directSkills: ['postgresql', 'mysql', 'sqlite', 'sql_server'],
  },
  {
    capabilityKey: 'relational_databases',
    directSkills: ['postgresql', 'mysql', 'sqlite', 'sql_server', 'sql'],
  },
  {
    capabilityKey: 'nosql',
    directSkills: ['mongodb', 'redis'],
  },
  {
    capabilityKey: 'cloud_computing',
    directSkills: ['aws', 'gcp', 'azure'],
  },
  {
    capabilityKey: 'containerization',
    directSkills: ['docker', 'kubernetes'],
  },
  {
    capabilityKey: 'infrastructure_as_code',
    directSkills: ['terraform', 'aws_cdk', 'pulumi', 'cloudformation'],
  },
  {
    capabilityKey: 'devops',
    umbrellaSkills: [
      'docker',
      'kubernetes',
      'terraform',
      'infrastructure_as_code',
      'aws_cdk',
      'pulumi',
      'cloudformation',
      'github_actions',
      'gitlab_ci',
      'jenkins',
      'circleci',
      'ci_cd',
    ],
  },
  {
    capabilityKey: 'automated_testing',
    directSkills: ['playwright', 'cypress', 'jest', 'vitest', 'pytest', 'selenium'],
  },
  {
    capabilityKey: 'version_control',
    directSkills: ['git'],
  },
  {
    capabilityKey: 'data_visualization',
    directSkills: ['tableau', 'power_bi', 'looker'],
  },
  {
    capabilityKey: 'machine_learning',
    directSkills: [
      'pytorch',
      'tensorflow',
      'keras',
      'jax',
      'scikit_learn',
      'deep_learning',
      'nlp',
      'computer_vision',
      'hugging_face',
    ],
  },
  {
    capabilityKey: 'deep_learning',
    directSkills: ['pytorch', 'tensorflow', 'keras', 'jax'],
  },
  {
    capabilityKey: 'vector_databases',
    directSkills: ['pinecone', 'weaviate', 'qdrant', 'milvus', 'chroma', 'faiss', 'pgvector'],
  },
  {
    capabilityKey: 'llm',
    directSkills: ['llm_apis', 'rag', 'agentic_ai', 'prompt_engineering'],
  },
  {
    capabilityKey: 'ehr',
    directSkills: ['epic_ehr', 'cerner'],
  },
  {
    capabilityKey: 'crm',
    directSkills: ['salesforce', 'hubspot'],
  },
  {
    capabilityKey: 'erp',
    directSkills: ['sap', 'netsuite'],
  },
  {
    capabilityKey: 'accounting_software',
    directSkills: ['quickbooks', 'sap', 'netsuite'],
  },
  {
    capabilityKey: 'ui_ux_design',
    directSkills: ['figma', 'sketch', 'adobe_xd', 'ux_research'],
  },
  {
    capabilityKey: 'project_management',
    directSkills: ['pmp', 'agile', 'jira'],
  },
];

const CAPABILITY_RULE_BY_KEY = new Map<string, CapabilityImplicationRule>(
  CAPABILITY_IMPLICATION_RULES.map((rule) => [rule.capabilityKey, rule]),
);

export function getCapabilityImplicationRule(
  capabilityKey: string,
): CapabilityImplicationRule | undefined {
  return CAPABILITY_RULE_BY_KEY.get(capabilityKey);
}

/**
 * Curated same-role sibling tool families eligible for OPTIONAL transparent
 * `partially_supported` (0.5x) transferable credit — NEVER `fully_supported`.
 *
 * Safety invariants:
 * - Regulated licenses/certifications (RN, CPA, PMP, ACLS, BLS, PE) are NEVER included.
 * - Distinct general-purpose programming languages (C++, Rust, Java, Python) are NEVER equated.
 */
export interface TransferableSkillFamily {
  id: string;
  label: string;
  skills: readonly string[];
}

export const TRANSFERABLE_SKILL_FAMILIES: readonly TransferableSkillFamily[] = [
  {
    id: 'frontend_frameworks',
    label: 'Frontend Frameworks',
    skills: ['react', 'angular', 'vue', 'nextjs', 'svelte'],
  },
  {
    id: 'deep_learning_frameworks',
    label: 'Deep Learning & ML Frameworks',
    skills: ['pytorch', 'tensorflow', 'keras', 'jax'],
  },
  {
    id: 'python_web_frameworks',
    label: 'Python Web Frameworks',
    skills: ['django', 'fastapi', 'flask'],
  },
  {
    id: 'cloud_platforms',
    label: 'Cloud Platforms',
    skills: ['aws', 'gcp', 'azure'],
  },
  {
    id: 'ci_cd_platforms',
    label: 'CI/CD Platforms',
    skills: ['github_actions', 'gitlab_ci', 'jenkins', 'circleci'],
  },
  {
    id: 'iac_tools',
    label: 'Infrastructure as Code Tools',
    skills: ['terraform', 'aws_cdk', 'pulumi', 'cloudformation'],
  },
  {
    id: 'relational_sql_engines',
    label: 'Relational SQL Databases',
    skills: ['postgresql', 'mysql', 'sqlite', 'sql_server'],
  },
  {
    id: 'vector_database_engines',
    label: 'Vector Databases',
    skills: ['pinecone', 'weaviate', 'qdrant', 'milvus', 'chroma', 'faiss', 'pgvector'],
  },
  {
    id: 'e2e_test_frameworks',
    label: 'End-to-End Test Automation',
    skills: ['playwright', 'cypress', 'selenium'],
  },
  {
    id: 'js_unit_test_runners',
    label: 'JavaScript Unit Test Runners',
    skills: ['jest', 'vitest'],
  },
  {
    id: 'bi_visualization_tools',
    label: 'BI & Data Visualization Tools',
    skills: ['tableau', 'power_bi', 'looker'],
  },
  {
    id: 'ui_design_tools',
    label: 'UI Design Tools',
    skills: ['figma', 'sketch', 'adobe_xd'],
  },
  {
    id: 'ehr_platforms',
    label: 'Electronic Health Record Systems',
    skills: ['epic_ehr', 'cerner'],
  },
  {
    id: 'crm_platforms',
    label: 'CRM Platforms',
    skills: ['salesforce', 'hubspot'],
  },
  {
    id: 'erp_accounting_platforms',
    label: 'ERP & Accounting Software',
    skills: ['sap', 'netsuite', 'quickbooks'],
  },
];

const TRANSFERABLE_FAMILY_BY_SKILL = new Map<string, TransferableSkillFamily>();
for (const family of TRANSFERABLE_SKILL_FAMILIES) {
  for (const skillKey of family.skills) {
    TRANSFERABLE_FAMILY_BY_SKILL.set(skillKey, family);
  }
}

export function getTransferableSkillFamily(skillKey: string): TransferableSkillFamily | undefined {
  return TRANSFERABLE_FAMILY_BY_SKILL.get(skillKey);
}

const ALIAS_TO_CANONICAL = new Map<string, string>();
const CANONICAL_TO_ENTRY = new Map<string, SkillAliasEntry>();

for (const entry of SKILL_ALIAS_DICTIONARY) {
  CANONICAL_TO_ENTRY.set(entry.canonicalKey, entry);
  ALIAS_TO_CANONICAL.set(entry.canonicalKey, entry.canonicalKey);
  ALIAS_TO_CANONICAL.set(entry.displayName.toLowerCase(), entry.canonicalKey);
  for (const alias of entry.aliases) {
    ALIAS_TO_CANONICAL.set(alias.toLowerCase(), entry.canonicalKey);
  }
}

export function canonicalizeSkillName(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  const direct = ALIAS_TO_CANONICAL.get(trimmed);
  if (direct) return direct;

  const slug = trimmed.replace(/[^a-z0-9+#.-]+/g, '_').replace(/^_+|_+$/g, '');
  return ALIAS_TO_CANONICAL.get(slug) ?? slug;
}

export function getSkillDisplayName(canonicalKey: string): string {
  return CANONICAL_TO_ENTRY.get(canonicalKey)?.displayName ?? canonicalKey.replace(/_/g, ' ');
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Boundary-safe term matcher that handles punctuation-bearing skills like
 * "C++", "C#", and "Node.js" while preventing "Java" from matching "JavaScript".
 */
export function textContainsSkillTerm(text: string, term: string): boolean {
  const cleaned = term.trim();
  if (!cleaned) return false;
  const escaped = escapeRegExp(cleaned);
  const pattern = new RegExp(`(?<![A-Za-z0-9_+#])${escaped}(?![A-Za-z0-9_+#])`, 'i');
  return pattern.test(text);
}

export function extractKnownSkillKeysFromText(text: string): string[] {
  const found = new Set<string>();
  for (const entry of SKILL_ALIAS_DICTIONARY) {
    for (const alias of entry.aliases) {
      if (textContainsSkillTerm(text, alias)) {
        found.add(entry.canonicalKey);
        break;
      }
    }
  }
  return Array.from(found);
}
