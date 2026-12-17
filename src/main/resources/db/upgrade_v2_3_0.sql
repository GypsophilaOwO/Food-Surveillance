-- v2.3.0 | 在已有 v2.1 追溯结构的目标库执行。保留原始暂停和台账，不创建业务事件。
SET NAMES utf8mb4;
-- 普通追溯写入共享锁，事件确认持有独占锁。不同账本互不影响。
CREATE TABLE IF NOT EXISTS incident_gate (
  source ENUM('FIELD','DEMO') PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO incident_gate(source) VALUES('FIELD'),('DEMO');

CREATE TABLE IF NOT EXISTS incident (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  title VARCHAR(120) NOT NULL,
  origin VARCHAR(80) NOT NULL,
  clue VARCHAR(600) NOT NULL,
  owner_name VARCHAR(80) NOT NULL,
  opened_by BIGINT NOT NULL,
  state ENUM('DRAFT','ACTIVE','CLOSED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  version INT NOT NULL DEFAULT 1,
  scope_version INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(id,source),
  KEY idx_incident_board(source,state,updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS incident_lot (
  incident_id BIGINT NOT NULL,
  source ENUM('FIELD','DEMO') NOT NULL,
  lot_id BIGINT NOT NULL,
  held TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY(incident_id,lot_id),
  KEY idx_incident_hold(source,lot_id,held),
  FOREIGN KEY (incident_id,source) REFERENCES incident(id,source),
  FOREIGN KEY (lot_id,source) REFERENCES trace_lot(id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS incident_scope (
  incident_id BIGINT NOT NULL,
  revision INT NOT NULL,
  digest CHAR(64) NOT NULL,
  snapshot JSON NOT NULL,
  created_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(incident_id,revision),
  FOREIGN KEY (incident_id) REFERENCES incident(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 公开公告只匹配人工发布时该版本的确认锅次。候选原料、数量及历史配方保存在内部快照。
CREATE TABLE IF NOT EXISTS incident_scope_item (
  incident_id BIGINT NOT NULL,
  revision INT NOT NULL,
  source ENUM('FIELD','DEMO') NOT NULL,
  run_id BIGINT NOT NULL,
  confirmed TINYINT NOT NULL,
  PRIMARY KEY(incident_id,revision,run_id),
  KEY idx_incident_run(source,run_id,confirmed),
  FOREIGN KEY (incident_id,revision) REFERENCES incident_scope(incident_id,revision),
  FOREIGN KEY (incident_id,source) REFERENCES incident(id,source),
  FOREIGN KEY (run_id,source) REFERENCES trace_run(id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS recall_task (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT NOT NULL,
  revision INT NOT NULL,
  stall_id BIGINT NOT NULL,
  stall_name VARCHAR(100) NOT NULL,
  state ENUM('OPEN','SIGNED','SUBMITTED','RETURNED','APPROVED') NOT NULL DEFAULT 'OPEN',
  due_at DATETIME NOT NULL,
  signed_by BIGINT,
  signed_at DATETIME,
  UNIQUE(incident_id,revision,stall_id),
  KEY idx_recall_site(stall_id,state,due_at),
  FOREIGN KEY (incident_id,revision) REFERENCES incident_scope(incident_id,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS recall_receipt (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  task_id BIGINT NOT NULL,
  operator_id BIGINT NOT NULL,
  evidence VARCHAR(600) NOT NULL,
  reconciliation JSON NOT NULL,
  image MEDIUMBLOB,
  media_type VARCHAR(24),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (task_id) REFERENCES recall_task(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS incident_notice (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT NOT NULL,
  revision INT NOT NULL,
  content VARCHAR(600) NOT NULL,
  contact VARCHAR(100) NOT NULL,
  state ENUM('DRAFT','PUBLISHED','WITHDRAWN','SUPERSEDED') NOT NULL DEFAULT 'DRAFT',
  author_id BIGINT NOT NULL,
  approved_by BIGINT,
  published_at DATETIME,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_notice_state(incident_id,state,revision),
  FOREIGN KEY (incident_id,revision) REFERENCES incident_scope(incident_id,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS incident_event (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  operator_id BIGINT NOT NULL,
  request_key VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  action VARCHAR(24) NOT NULL,
  incident_id BIGINT,
  version INT,
  revision INT,
  stall_id BIGINT,
  lot_id BIGINT,
  reason VARCHAR(600) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(source,operator_id,request_key),
  UNIQUE(incident_id,version),
  FOREIGN KEY (incident_id,source) REFERENCES incident(id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
