-- v2.1.0 | 连接目标库后执行。仅新增结构，不自动填充演示记录。
-- source 与原料、批次、供餐记录共同参与外键，禁止跨账使用。
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS trace_supplier (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(120) NOT NULL,
  active TINYINT NOT NULL DEFAULT 1,
  UNIQUE (source,code), UNIQUE (id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trace_material (
  source ENUM('FIELD','DEMO') NOT NULL,
  ingredient_id BIGINT NOT NULL,
  unit ENUM('枚','克','千克','毫升','升','件','袋') NOT NULL,
  PRIMARY KEY (source,ingredient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trace_lot (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  code VARCHAR(48) NOT NULL,
  supplier_id BIGINT NOT NULL,
  ingredient_id BIGINT NOT NULL,
  ingredient_name VARCHAR(100) NOT NULL,
  external_code VARCHAR(100) COLLATE utf8mb4_bin,
  paused TINYINT NOT NULL DEFAULT 0,
  UNIQUE (id,source), UNIQUE (source,code),
  UNIQUE (source,supplier_id,ingredient_id,external_code),
  FOREIGN KEY (supplier_id,source) REFERENCES trace_supplier(id,source),
  FOREIGN KEY (source,ingredient_id) REFERENCES trace_material(source,ingredient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trace_receipt (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  lot_id BIGINT NOT NULL,
  stall_id BIGINT NOT NULL,
  stall_name VARCHAR(100) NOT NULL,
  parent_id BIGINT,
  received_at DATETIME NOT NULL,
  accepted TINYINT NOT NULL,
  quantity DECIMAL(15,3) NOT NULL,
  available DECIMAL(15,3) NOT NULL,
  returned DECIMAL(15,3) NOT NULL DEFAULT 0,
  ticket VARCHAR(120) NOT NULL,
  operator_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (id,source), UNIQUE (source,stall_id,ticket,lot_id),
  KEY idx_trace_in (source,stall_id,received_at),
  KEY idx_trace_ticket (source,ticket),
  CHECK (quantity>0 AND available>=0 AND returned>=0 AND available+returned<=quantity),
  CHECK (accepted=1 OR available=0),
  FOREIGN KEY (lot_id,source) REFERENCES trace_lot(id,source),
  FOREIGN KEY (parent_id,source) REFERENCES trace_receipt(id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trace_run (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  stall_id BIGINT NOT NULL,
  stall_name VARCHAR(100) NOT NULL,
  scene VARCHAR(24) NOT NULL,
  dish_id BIGINT NOT NULL,
  dish_name VARCHAR(100) NOT NULL,
  recipe JSON NOT NULL,
  meal VARCHAR(20) NOT NULL,
  pot VARCHAR(32) NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  served_on DATE GENERATED ALWAYS AS (DATE(starts_at)) STORED,
  complete TINYINT NOT NULL DEFAULT 0,
  revision INT NOT NULL DEFAULT 1,
  operator_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  inspection_id BIGINT NULL,
  UNIQUE (id,source), UNIQUE (inspection_id),
  UNIQUE (source,stall_id,dish_id,served_on,meal,pot),
  KEY idx_trace_runs (source,starts_at), KEY idx_trace_pending (source,complete,stall_id,starts_at),
  KEY idx_trace_pot (source,pot),
  CHECK (ends_at>starts_at), CHECK (source='FIELD' OR inspection_id IS NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trace_usage (
  source ENUM('FIELD','DEMO') NOT NULL,
  run_id BIGINT NOT NULL,
  receipt_id BIGINT NOT NULL,
  quantity DECIMAL(15,3) NOT NULL,
  PRIMARY KEY (run_id,receipt_id),
  CHECK (quantity>0),
  FOREIGN KEY (run_id,source) REFERENCES trace_run(id,source),
  FOREIGN KEY (receipt_id,source) REFERENCES trace_receipt(id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 事件与业务同事务提交。相同请求仅重放第一次成功的结果，撤销与补证保留原始记录。
CREATE TABLE IF NOT EXISTS trace_event (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  source ENUM('FIELD','DEMO') NOT NULL,
  operator_id BIGINT NOT NULL,
  request_id VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
  action VARCHAR(32) NOT NULL,
  target_id BIGINT,
  fingerprint CHAR(64) NOT NULL,
  stall_id BIGINT,
  lot_id BIGINT,
  run_id BIGINT,
  reason VARCHAR(300),
  payload JSON NOT NULL,
  result_id BIGINT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source,operator_id,request_id),
  KEY idx_trace_lot_history (source,lot_id,id),
  KEY idx_trace_run_history (source,run_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
