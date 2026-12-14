<?php
declare(strict_types=1);

date_default_timezone_set('Asia/Kolkata');

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    http_response_code(503);
    echo json_encode(['error' => 'API is not configured. Copy api/config.example.php to api/config.php and set database credentials.']);
    exit;
}
$config = require $configFile;
$origin = $config['allowed_origin'] ?? '';
if ($origin !== '' && isset($_SERVER['HTTP_ORIGIN']) && hash_equals($origin, $_SERVER['HTTP_ORIGIN'])) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Credentials: true');
}
header('Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-CSRF-Token, Authorization');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

session_name($config['session_name'] ?? 'SARMAUDITSESSID');
// A root cookie path keeps PHP sessions available to the Vite /api proxy in development
// and to the project subdirectory when deployed under XAMPP.
session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'httponly' => true, 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'samesite' => 'Lax']);
session_start();

function respond(mixed $data, int $status = 200): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function body(): array {
    $payload = json_decode(file_get_contents('php://input'), true);
    if (!is_array($payload)) respond(['error' => 'A JSON request body is required.'], 400);
    return $payload;
}
function cleanText(mixed $value, string $field, int $max = 500, bool $required = false): ?string {
    if (!is_string($value) && !is_numeric($value)) {
        if ($required) respond(['error' => "$field is required."], 422);
        return null;
    }
    $value = trim((string)$value);
    if ($required && $value === '') respond(['error' => "$field is required."], 422);
    if (mb_strlen($value) > $max) respond(['error' => "$field exceeds $max characters."], 422);
    return $value === '' ? null : $value;
}
function db(array $config): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $db = $config['db'];
    $port = (int)($db['port'] ?? 3306);
    $charset = $db['charset'] ?? 'utf8mb4';
    $dsnList = [];

    $primaryHost = (string)($db['host'] ?? '127.0.0.1');
    if ($primaryHost === 'localhost') {
        $dsnList[] = sprintf('mysql:host=localhost;dbname=%s;charset=%s', $db['database'], $charset);
        $dsnList[] = sprintf('mysql:host=127.0.0.1;port=%d;dbname=%s;charset=%s', $port, $db['database'], $charset);
    } else {
        $dsnList[] = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', $primaryHost, $port, $db['database'], $charset);
        if (($config['env'] ?? '') === 'production') {
            $dsnList[] = sprintf('mysql:host=localhost;dbname=%s;charset=%s', $db['database'], $charset);
            $dsnList[] = sprintf('mysql:host=127.0.0.1;port=%d;dbname=%s;charset=%s', $port, $db['database'], $charset);
        }
    }
    if (!empty($db['remote_host'])) {
        $dsnList[] = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', $db['remote_host'], $port, $db['database'], $charset);
    }
    $dsnList = array_values(array_unique($dsnList));

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 5,
    ];

    $lastError = null;
    foreach ($dsnList as $dsn) {
        try {
            $pdo = new PDO($dsn, $db['username'], $db['password'], $options);
            try { $pdo->exec("SET time_zone = '+05:30'"); } catch (Throwable) {}
            return $pdo;
        } catch (PDOException $e) {
            $lastError = $e;
        }
    }

    error_log('SarMAudit database connection failed: ' . ($lastError ? $lastError->getMessage() : 'unknown error'));
    $diag = ($config['env'] ?? 'unknown') . ':' . ($lastError ? $lastError->getCode() : '0');
    respond(['error' => 'Database connection failed. Check the API configuration.', 'diag' => $diag], 503);
}
function authorizationHeader(): string {
    $raw = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($raw !== '') return $raw;
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp((string)$name, 'Authorization') === 0 && is_string($value) && $value !== '') return $value;
        }
    }
    if (function_exists('apache_request_headers')) {
        foreach (apache_request_headers() as $name => $value) {
            if (strcasecmp((string)$name, 'Authorization') === 0 && is_string($value) && $value !== '') return $value;
        }
    }
    return '';
}
function user(): ?array {
    $authorization = authorizationHeader();
    if (preg_match('/^Bearer\s+([A-Za-z0-9._-]{40,})$/', $authorization, $matches)) {
        $pdo = $GLOBALS['API_PDO'] ?? null;
        if (!$pdo instanceof PDO) return null;
        $stmt = $pdo->prepare("SELECT u.id,u.full_name,u.email,u.phone,u.region,r.name role,t.id token_id FROM api_tokens t JOIN users u ON u.id=t.user_id JOIN roles r ON r.id=u.role_id WHERE t.token_hash=? AND t.revoked_at IS NULL AND t.expires_at>NOW() AND u.activity_status='active' LIMIT 1");
        $stmt->execute([hash('sha256', $matches[1])]);
        $record = $stmt->fetch();
        if (!$record) return null;
        $pdo->prepare('UPDATE api_tokens SET last_used_at=NOW() WHERE id=?')->execute([$record['token_id']]);
        unset($record['token_id']);
        return $record;
    }
    if (isset($_SESSION['user'])) return $_SESSION['user'];
    return null;
}
function requireUser(): array { $user = user(); if (!$user) respond(['error' => 'Authentication required.'], 401); return $user; }
function requireManager(): array { $user = requireUser(); if (!in_array($user['role'], ['admin','manager'], true)) respond(['error' => 'You do not have permission to manage this data.'], 403); return $user; }
function requireCsrf(): void {
    if (preg_match('/^Bearer\s+/', authorizationHeader())) return;
    $received = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (empty($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $received)) respond(['error' => 'Invalid or missing CSRF token.'], 419);
}
function audit(PDO $pdo, ?int $actor, string $action, string $type, ?int $id, array $details = []): void {
    $stmt = $pdo->prepare('INSERT INTO audit_log (actor_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)');
    $stmt->execute([$actor, $action, $type, $id, $details ? json_encode($details, JSON_UNESCAPED_UNICODE) : null]);
}
function idParam(string $raw): int { if (!ctype_digit($raw) || (int)$raw < 1) respond(['error' => 'Invalid record ID.'], 400); return (int)$raw; }
function ensureUserLocationColumns(PDO $pdo): void {
    static $checked = false;
    if ($checked) return;
    $checked = true;
    try {
        if ($pdo->query("SHOW COLUMNS FROM users LIKE 'last_latitude'")->fetch()) return;
        $pdo->exec('ALTER TABLE users ADD COLUMN last_latitude DECIMAL(10,7) NULL AFTER region, ADD COLUMN last_longitude DECIMAL(10,7) NULL AFTER last_latitude, ADD COLUMN last_accuracy DECIMAL(8,2) NULL AFTER last_longitude, ADD COLUMN last_location_at DATETIME NULL AFTER last_accuracy, ADD COLUMN last_site_id VARCHAR(64) NULL AFTER last_location_at');
    } catch (Throwable) {}
}

$pdo = db($config);
$GLOBALS['API_PDO'] = $pdo;
$method = $_SERVER['REQUEST_METHOD'];
$path = trim(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '', '/');
$apiPrefix = trim(dirname($_SERVER['SCRIPT_NAME'] ?? '/api/index.php'), '/');
if ($apiPrefix !== '' && str_starts_with($path, $apiPrefix . '/')) $path = substr($path, strlen($apiPrefix) + 1);
$segments = array_values(array_filter(explode('/', $path)));
$resource = $segments[0] ?? '';
$recordId = isset($segments[1]) && ctype_digit($segments[1]) ? idParam($segments[1]) : null;

if ($resource === 'health' && $method === 'GET') respond(['ok' => true, 'service' => 'SarMAudit API', 'time' => gmdate(DATE_ATOM)]);
if ($resource === 'auth' && ($segments[1] ?? '') === 'csrf' && $method === 'GET') {
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    respond(['csrf_token' => $_SESSION['csrf'], 'user' => user()]);
}
if ($resource === 'auth' && ($segments[1] ?? '') === 'login' && $method === 'POST') {
    $data = body();
    $email = strtolower(cleanText($data['email'] ?? null, 'Email', 190, true));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) respond(['error' => 'Enter a valid email address.'], 422);
    $stmt = $pdo->prepare("SELECT u.id,u.full_name,u.email,u.region,u.password_hash,r.name role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.email=? AND u.activity_status='active' LIMIT 1");
    $stmt->execute([$email]); $record = $stmt->fetch();
    if (!$record || !password_verify((string)($data['password'] ?? ''), $record['password_hash'])) respond(['error' => 'Email or password is incorrect.'], 401);
    unset($record['password_hash']);
    $pdo->prepare('UPDATE users SET last_login_at=NOW() WHERE id=?')->execute([$record['id']]);
    if (!empty($data['device_name'])) {
        if (!in_array($record['role'], ['housekeeper','technician'], true)) respond(['error' => 'The mobile field app is for housekeepers and technicians.'], 403);
        $deviceName = cleanText($data['device_name'], 'Device name', 120, true);
        $rawToken = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
        $expires = (new DateTimeImmutable('+30 days'))->format('Y-m-d H:i:s');
        $stmt = $pdo->prepare('INSERT INTO api_tokens (user_id, token_hash, device_name, expires_at) VALUES (?, ?, ?, ?)');
        $stmt->execute([$record['id'], hash('sha256', $rawToken), $deviceName, $expires]);
        respond(['user' => $record, 'access_token' => $rawToken, 'expires_at' => $expires]);
    }
    session_regenerate_id(true); $_SESSION['user'] = $record; $_SESSION['csrf'] = bin2hex(random_bytes(32));
    respond(['user' => $record, 'csrf_token' => $_SESSION['csrf']]);
}
if ($resource === 'auth' && ($segments[1] ?? '') === 'logout' && $method === 'POST') {
    $current = requireUser(); requireCsrf();
    $authorization = authorizationHeader();
    if (preg_match('/^Bearer\s+([A-Za-z0-9._-]{40,})$/', $authorization, $matches)) {
        $pdo->prepare('UPDATE api_tokens SET revoked_at=NOW() WHERE token_hash=? AND user_id=?')->execute([hash('sha256', $matches[1]), $current['id']]);
        respond(['ok' => true]);
    }
    $_SESSION = []; session_regenerate_id(true); respond(['ok' => true]);
}
if ($resource === 'auth' && ($segments[1] ?? '') === 'me' && $method === 'GET') {
    $currentUser = user();
    if (isset($_SESSION['user']) && empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
    respond(['user' => $currentUser, 'csrf_token' => $_SESSION['csrf'] ?? null]);
}

if ($resource === 'location' && $method === 'POST') {
    $actor = requireUser(); requireCsrf();
    ensureUserLocationColumns($pdo);
    $d = body();
    $lat = isset($d['latitude']) && is_numeric($d['latitude']) ? (float)$d['latitude'] : null;
    $lng = isset($d['longitude']) && is_numeric($d['longitude']) ? (float)$d['longitude'] : null;
    if ($lat === null || $lng === null || $lat < -90 || $lat > 90 || $lng < -180 || $lng > 180) {
        respond(['error' => 'Valid GPS coordinates are required.'], 422);
    }
    $acc = isset($d['accuracy']) && is_numeric($d['accuracy']) ? round((float)$d['accuracy'], 2) : null;
    $siteLabel = cleanText($d['site_id'] ?? null, 'Site ID', 64);
    $stmt = $pdo->prepare('UPDATE users SET last_latitude=?, last_longitude=?, last_accuracy=?, last_location_at=NOW(), last_site_id=COALESCE(?, last_site_id) WHERE id=?');
    $stmt->execute([$lat, $lng, $acc, $siteLabel, (int)$actor['id']]);
    respond(['ok' => true, 'last_location_at' => date('Y-m-d H:i:s')]);
}

if ($resource === 'dashboard' && $method === 'GET') {
    requireManager();
    ensureUserLocationColumns($pdo);
    $today = date('Y-m-d');
    $summary = [];
    $summary['active_sites'] = (int)$pdo->query("SELECT COUNT(*) FROM sites WHERE activity_status='active'")->fetchColumn();
    $summary['visits_today'] = (int)$pdo->query("SELECT COUNT(*) FROM visits WHERE DATE(check_in_at)=CURDATE()")->fetchColumn();
    $summary['completed_today'] = (int)$pdo->query("SELECT COUNT(*) FROM visits WHERE DATE(check_in_at)=CURDATE() AND visit_status IN ('submitted','approved','escalated')")->fetchColumn();
    $summary['pending_review'] = (int)$pdo->query("SELECT COUNT(*) FROM visits WHERE visit_status='submitted'")->fetchColumn();
    $summary['exceptions_today'] = (int)$pdo->query("SELECT COUNT(*) FROM visit_answers a JOIN visits v ON v.id=a.visit_id WHERE DATE(v.check_in_at)=CURDATE() AND a.result='fail'")->fetchColumn();
    $summary['field_staff'] = (int)$pdo->query("SELECT COUNT(*) FROM users u JOIN roles r ON r.id=u.role_id WHERE u.activity_status='active' AND r.name IN ('housekeeper','technician')")->fetchColumn();
    $summary['on_duty'] = (int)$pdo->query("SELECT COUNT(DISTINCT auditor_id) FROM visits WHERE DATE(check_in_at)=CURDATE() AND visit_status='in_progress'")->fetchColumn();
    $scores = $pdo->query("SELECT SUM(result='pass') passed,COUNT(result) total FROM visit_answers")->fetch();
    $summary['compliance'] = (int)$scores['total'] > 0 ? round(((int)$scores['passed'] / (int)$scores['total']) * 100, 1) : 0;
    $recent = $pdo->query("SELECT v.id,v.visit_code,v.visit_status,v.check_in_at,v.incident_reported,s.site_id,s.city,s.state,b.name bank,u.full_name auditor_name,r.name auditor_role,(SELECT COUNT(*) FROM visit_answers a WHERE a.visit_id=v.id AND a.result='pass') passed,(SELECT COUNT(*) FROM visit_answers a WHERE a.visit_id=v.id AND a.result='fail') failed,(SELECT COUNT(*) FROM visit_answers a WHERE a.visit_id=v.id AND a.result IS NOT NULL) answered,(SELECT COUNT(*) FROM checklist_questions cq WHERE cq.template_id=v.checklist_template_id AND cq.activity_status='active') total_questions FROM visits v JOIN sites s ON s.id=v.site_id JOIN banks b ON b.id=s.bank_id JOIN users u ON u.id=v.auditor_id JOIN roles r ON r.id=u.role_id ORDER BY v.check_in_at DESC LIMIT 8")->fetchAll();
    $weeklyStmt = $pdo->prepare("SELECT DATE(check_in_at) visit_date,COUNT(*) visits,SUM(visit_status IN ('submitted','approved','escalated')) completed FROM visits WHERE check_in_at>=? AND check_in_at<? GROUP BY DATE(check_in_at) ORDER BY visit_date");
    $weeklyStmt->execute([date('Y-m-d', strtotime('-6 days')), date('Y-m-d', strtotime('+1 day'))]);
    $teamLocations = $pdo->query("SELECT u.id,u.full_name,u.phone,u.region,r.name role,u.last_latitude,u.last_longitude,u.last_accuracy,u.last_location_at,u.last_site_id,(SELECT s2.site_id FROM visits v2 JOIN sites s2 ON s2.id=v2.site_id WHERE v2.auditor_id=u.id AND v2.visit_status='in_progress' AND DATE(v2.check_in_at)=CURDATE() ORDER BY v2.check_in_at DESC LIMIT 1) active_visit_site,(SELECT COUNT(*) FROM visits v3 WHERE v3.auditor_id=u.id AND DATE(v3.check_in_at)=CURDATE() AND v3.visit_status IN ('submitted','approved','escalated')) visits_done_today FROM users u JOIN roles r ON r.id=u.role_id WHERE u.activity_status='active' AND r.name IN ('housekeeper','technician') ORDER BY (u.last_location_at IS NULL), u.last_location_at DESC, u.full_name ASC")->fetchAll();
    respond(['summary'=>$summary,'recent_visits'=>$recent,'weekly'=>$weeklyStmt->fetchAll(),'team_locations'=>$teamLocations,'as_of'=>$today]);
}

if ($resource === 'customers' || $resource === 'banks') {
    $table = $resource;
    if ($method === 'GET') { requireUser(); respond($pdo->query("SELECT id,name,activity_status,created_at,updated_at FROM $table ORDER BY name")->fetchAll()); }
    if ($method === 'POST') {
        $actor = requireManager(); requireCsrf(); $name = cleanText(body()['name'] ?? null, 'Name', 160, true);
        try { $stmt=$pdo->prepare("INSERT INTO $table (name) VALUES (?)"); $stmt->execute([$name]); $id=(int)$pdo->lastInsertId(); audit($pdo,(int)$actor['id'],'created',rtrim($table,'s'),$id,['name'=>$name]); respond(['id'=>$id,'name'=>$name,'activity_status'=>'active'],201); }
        catch (PDOException $e) { if ($e->getCode()==='23000') respond(['error'=>'This name already exists.'],409); throw $e; }
    }
    if ($method === 'PATCH' && $recordId) {
        $actor=requireManager();requireCsrf();$data=body();
        $status=$data['activity_status']??null;
        if(!in_array($status,['active','inactive'],true))respond(['error'=>'Choose active or inactive status.'],422);
        $stmt=$pdo->prepare("UPDATE $table SET activity_status=? WHERE id=?");$stmt->execute([$status,$recordId]);
        if(!$stmt->rowCount())respond(['error'=>'Master record not found or unchanged.'],404);
        audit($pdo,(int)$actor['id'],'status_changed',rtrim($table,'s'),$recordId,['activity_status'=>$status]);respond(['ok'=>true]);
    }
}

if ($resource === 'sites') {
    if ($method === 'GET') {
        $actor=requireUser(); $sql="SELECT s.*,c.name customer,b.name bank FROM sites s JOIN customers c ON c.id=s.customer_id JOIN banks b ON b.id=s.bank_id WHERE 1=1"; $params=[];
        if ($actor['role']==='housekeeper'||$actor['role']==='technician') { $sql.=" AND s.activity_status='active' AND EXISTS (SELECT 1 FROM site_assignments a WHERE a.site_id=s.id AND a.user_id=? AND a.activity_status='active' AND a.starts_on<=CURDATE() AND (a.ends_on IS NULL OR a.ends_on>=CURDATE()))"; $params[]=$actor['id']; }
        if (isset($_GET['q'])) { $sql.=' AND (s.site_id LIKE ? OR s.city LIKE ? OR s.state LIKE ? OR b.name LIKE ?)'; $q='%'.trim((string)$_GET['q']).'%'; array_push($params,$q,$q,$q,$q); }
        $sql.=' ORDER BY s.updated_at DESC'; $stmt=$pdo->prepare($sql);$stmt->execute($params);respond($stmt->fetchAll());
    }
    if ($method==='POST') {
        $actor=requireManager();requireCsrf();$d=body();$siteId=cleanText($d['site_id']??null,'Site ID',80,true);$siteCode=cleanText($d['site_code']??null,'Site code',80,true);$city=cleanText($d['city']??null,'City',100,true);$state=cleanText($d['state']??null,'State',100,true);$address=cleanText($d['address']??null,'Address',500,true);$customerId=(int)($d['customer_id']??0);$bankId=(int)($d['bank_id']??0);
        if($customerId<1||$bankId<1)respond(['error'=>'Select a valid customer and bank.'],422);
        try{$stmt=$pdo->prepare('INSERT INTO sites (site_id,site_code,city,state,pincode,address,customer_id,bank_id) VALUES (?,?,?,?,?,?,?,?)');$stmt->execute([$siteId,$siteCode,$city,$state,cleanText($d['pincode']??null,'Pincode',16),$address,$customerId,$bankId]);$id=(int)$pdo->lastInsertId();audit($pdo,(int)$actor['id'],'created','site',$id,['site_id'=>$siteId]);respond(['id'=>$id,'site_id'=>$siteId],201);}catch(PDOException $e){if($e->getCode()==='23000')respond(['error'=>'Site ID already exists or selected master record is invalid.'],409);throw $e;}
    }
    if ($method==='PATCH'&&$recordId) {
        $actor=requireManager();requireCsrf();$d=body();$allowed=['site_code','city','state','pincode','address','activity_status','customer_id','bank_id'];$sets=[];$params=[];
        foreach($allowed as $field){if(array_key_exists($field,$d)){$sets[]="$field=?";$params[]=$field==='activity_status'?(in_array($d[$field],['active','inactive'],true)?$d[$field]:respond(['error'=>'Invalid activity status.'],422)):(in_array($field,['customer_id','bank_id'],true)?(int)$d[$field]:cleanText($d[$field],$field,$field==='address'?500:100,$field!=='pincode'));}}
        if(!$sets)respond(['error'=>'No supported fields to update.'],422);$params[]=$recordId;$pdo->prepare('UPDATE sites SET '.implode(',',$sets).' WHERE id=?')->execute($params);audit($pdo,(int)$actor['id'],'updated','site',$recordId);respond(['ok'=>true]);
    }
}

if ($resource === 'users') {
    if($method==='GET'){requireManager();ensureUserLocationColumns($pdo);$stmt=$pdo->query('SELECT u.id,u.full_name,u.email,u.phone,u.region,u.activity_status,r.name role,u.created_at,u.last_latitude,u.last_longitude,u.last_accuracy,u.last_location_at,u.last_site_id FROM users u JOIN roles r ON r.id=u.role_id ORDER BY u.full_name');respond($stmt->fetchAll());}
    if($method==='POST'){$actor=requireManager();requireCsrf();$d=body();$name=cleanText($d['full_name']??null,'Full name',160,true);$email=strtolower(cleanText($d['email']??null,'Email',190,true));if(!filter_var($email,FILTER_VALIDATE_EMAIL))respond(['error'=>'Enter a valid email address.'],422);$role=cleanText($d['role']??null,'Role',32,true);if(!in_array($role,['admin','manager','housekeeper','technician'],true))respond(['error'=>'Choose a supported role.'],422);if($role==='admin'&&$actor['role']!=='admin')respond(['error'=>'Only an admin can create another admin.'],403);$password=(string)($d['password']??'');if(strlen($password)<8)respond(['error'=>'Set a password with at least 8 characters.'],422);$stmt=$pdo->prepare('SELECT id FROM roles WHERE name=?');$stmt->execute([$role]);$roleId=$stmt->fetchColumn();try{$stmt=$pdo->prepare('INSERT INTO users (role_id,full_name,email,phone,password_hash,region) VALUES (?,?,?,?,?,?)');$stmt->execute([$roleId,$name,$email,cleanText($d['phone']??null,'Phone',32),password_hash($password,PASSWORD_DEFAULT),cleanText($d['region']??null,'Region',100)]);$id=(int)$pdo->lastInsertId();audit($pdo,(int)$actor['id'],'created','user',$id,['role'=>$role]);respond(['id'=>$id,'full_name'=>$name,'email'=>$email,'role'=>$role],201);}catch(PDOException $e){if($e->getCode()==='23000')respond(['error'=>'A user with this email already exists.'],409);throw $e;}}
    if($method==='PATCH'&&$recordId){$actor=requireManager();requireCsrf();$d=body();$status=$d['activity_status']??'';if(!in_array($status,['active','inactive'],true))respond(['error'=>'Choose active or inactive status.'],422);$stmt=$pdo->prepare('UPDATE users SET activity_status=? WHERE id=?');$stmt->execute([$status,$recordId]);if(!$stmt->rowCount())respond(['error'=>'User not found or unchanged.'],404);audit($pdo,(int)$actor['id'],'status_changed','user',$recordId,['activity_status'=>$status]);respond(['ok'=>true]);}
}

if ($resource === 'assignments') {
    if($method==='GET'){$actor=requireUser();$sql="SELECT a.*,a.site_id AS site_db_id,s.site_id,s.site_code,s.city,s.state,b.name bank,u.full_name staff_name,r.name role,by_user.full_name assigned_by_name FROM site_assignments a JOIN sites s ON s.id=a.site_id JOIN banks b ON b.id=s.bank_id JOIN users u ON u.id=a.user_id JOIN roles r ON r.id=u.role_id JOIN users by_user ON by_user.id=a.assigned_by";$params=[];if(in_array($actor['role'],['housekeeper','technician'],true)){$sql.=" WHERE a.user_id=? AND a.activity_status='active' AND s.activity_status='active' AND a.starts_on<=CURDATE() AND (a.ends_on IS NULL OR a.ends_on>=CURDATE())";$params[]=$actor['id'];}$sql.=' ORDER BY a.starts_on DESC, s.site_id ASC';$stmt=$pdo->prepare($sql);$stmt->execute($params);respond($stmt->fetchAll());}
    if($method==='POST'){$actor=requireManager();requireCsrf();$d=body();$userId=(int)($d['user_id']??0);$siteIds=$d['site_ids']??[];$start=cleanText($d['starts_on']??null,'Start date',10,true);if(!preg_match('/^\d{4}-\d{2}-\d{2}$/',$start)||$userId<1||!is_array($siteIds)||!$siteIds)respond(['error'=>'Choose a team member, at least one site and a valid start date.'],422);$uniqueSiteIds=array_values(array_filter(array_unique(array_map('intval',$siteIds)),fn($id)=>$id>0));if(!$uniqueSiteIds)respond(['error'=>'Select at least one valid site.'],422);$placeholders=implode(',',array_fill(0,count($uniqueSiteIds),'?'));$conflictStmt=$pdo->prepare("SELECT DISTINCT s.site_id FROM site_assignments a JOIN sites s ON s.id=a.site_id WHERE a.site_id IN ($placeholders) AND a.activity_status='active' AND (a.ends_on IS NULL OR a.ends_on>=CURDATE())");$conflictStmt->execute($uniqueSiteIds);$conflicts=$conflictStmt->fetchAll(PDO::FETCH_COLUMN);if($conflicts)respond(['error'=>'Already assigned: '.implode(', ',$conflicts).'. Unassign first before assigning again.'],409);$pdo->beginTransaction();try{$stmt=$pdo->prepare('INSERT INTO site_assignments (site_id,user_id,assigned_by,starts_on,ends_on) VALUES (?,?,?,?,?)');foreach($uniqueSiteIds as $siteId){$stmt->execute([$siteId,$userId,$actor['id'],$start,cleanText($d['ends_on']??null,'End date',10)]);}$pdo->commit();audit($pdo,(int)$actor['id'],'created','assignment',null,['user_id'=>$userId,'site_ids'=>$uniqueSiteIds]);respond(['ok'=>true],201);}catch(Throwable $e){$pdo->rollBack();throw $e;}}
    if($method==='PATCH'&&$recordId){$actor=requireManager();requireCsrf();$d=body();$status=$d['activity_status']??'';if(!in_array($status,['active','inactive'],true))respond(['error'=>'Choose active or inactive status.'],422);if($status==='active'){$currentStmt=$pdo->prepare('SELECT site_id FROM site_assignments WHERE id=?');$currentStmt->execute([$recordId]);$sitePk=$currentStmt->fetchColumn();if(!$sitePk)respond(['error'=>'Assignment not found.'],404);$dupStmt=$pdo->prepare("SELECT s.site_id FROM site_assignments a JOIN sites s ON s.id=a.site_id WHERE a.site_id=? AND a.id<>? AND a.activity_status='active' AND (a.ends_on IS NULL OR a.ends_on>=CURDATE()) LIMIT 1");$dupStmt->execute([$sitePk,$recordId]);if($taken=$dupStmt->fetchColumn())respond(['error'=>"Site $taken is already assigned. Unassign the active assignment first."],409);}$stmt=$pdo->prepare('UPDATE site_assignments SET activity_status=? WHERE id=?');$stmt->execute([$status,$recordId]);if(!$stmt->rowCount())respond(['error'=>'Assignment not found or unchanged.'],404);audit($pdo,(int)$actor['id'],'status_changed','assignment',$recordId,['activity_status'=>$status]);respond(['ok'=>true]);}
}

if ($resource === 'checklist') {
    if ($method === 'GET') {
        $actor = requireUser();
        $isField = in_array($actor['role'], ['housekeeper', 'technician'], true);
        $sql = "SELECT t.id template_id,t.name,t.version,q.id question_id,q.category,q.question_text,q.response_type,q.photo_required,q.sort_order,q.activity_status
                FROM checklist_templates t
                JOIN checklist_questions q ON q.template_id=t.id
                WHERE t.activity_status='active'";
        if ($isField) {
            $sql .= " AND q.activity_status='active'";
        }
        $sql .= ' ORDER BY q.sort_order';
        $stmt = $pdo->query($sql);
        respond($stmt->fetchAll());
    }
    if($method==='POST'){$actor=requireManager();requireCsrf();$d=body();$text=cleanText($d['question_text']??null,'Question',500,true);$category=cleanText($d['category']??null,'Category',120,true);$type=cleanText($d['response_type']??'pass_fail','Response type',20,true);if(!in_array($type,['pass_fail','yes_no','text','number'],true))respond(['error'=>'Choose a supported response type.'],422);$templateId=(int)($d['template_id']??$pdo->query("SELECT id FROM checklist_templates WHERE activity_status='active' ORDER BY version DESC LIMIT 1")->fetchColumn());if($templateId<1)respond(['error'=>'Create an active checklist template first.'],409);$sort=(int)$pdo->query('SELECT COALESCE(MAX(sort_order),0)+1 FROM checklist_questions WHERE template_id='.(int)$templateId)->fetchColumn();$stmt=$pdo->prepare('INSERT INTO checklist_questions (template_id,category,question_text,response_type,photo_required,sort_order) VALUES (?,?,?,?,?,?)');$stmt->execute([$templateId,$category,$text,$type,!empty($d['photo_required'])?1:0,$sort]);$id=(int)$pdo->lastInsertId();audit($pdo,(int)$actor['id'],'created','checklist_question',$id);respond(['question_id'=>$id,'template_id'=>$templateId,'category'=>$category,'question_text'=>$text,'response_type'=>$type,'photo_required'=>!empty($d['photo_required']),'sort_order'=>$sort,'activity_status'=>'active'],201);}
    if($method==='PATCH'&&$recordId){$actor=requireManager();requireCsrf();$d=body();$fields=[];$values=[];foreach(['question_text'=>500,'category'=>120] as $key=>$limit){if(array_key_exists($key,$d)){$fields[]="$key=?";$values[]=cleanText($d[$key],$key,$limit,true);}}if(array_key_exists('photo_required',$d)){$fields[]='photo_required=?';$values[]=!empty($d['photo_required'])?1:0;}if(array_key_exists('activity_status',$d)){if(!in_array($d['activity_status'],['active','inactive'],true))respond(['error'=>'Choose active or inactive status.'],422);$fields[]='activity_status=?';$values[]=$d['activity_status'];}if(!$fields)respond(['error'=>'No supported checklist fields were provided.'],422);$values[]=$recordId;$stmt=$pdo->prepare('UPDATE checklist_questions SET '.implode(',',$fields).' WHERE id=?');$stmt->execute($values);audit($pdo,(int)$actor['id'],'updated','checklist_question',$recordId);respond(['ok'=>true]);}
}

if ($resource === 'evidence' && $method === 'GET' && $recordId) {
    $actor = requireUser();
    $stmt = $pdo->prepare('SELECT e.file_path,e.mime_type,v.auditor_id FROM visit_evidence e JOIN visits v ON v.id=e.visit_id WHERE e.id=? LIMIT 1');
    $stmt->execute([$recordId]);
    $fileRecord = $stmt->fetch();
    if (!$fileRecord) respond(['error' => 'Evidence not found.'], 404);
    if (in_array($actor['role'], ['housekeeper','technician'], true) && (int)$fileRecord['auditor_id'] !== (int)$actor['id']) respond(['error' => 'You do not have access to this evidence.'], 403);
    $storageRoot = realpath(__DIR__ . '/storage/evidence');
    $filePath = realpath(__DIR__ . '/' . $fileRecord['file_path']);
    if (!$storageRoot || !$filePath || !str_starts_with($filePath, $storageRoot . DIRECTORY_SEPARATOR) || !is_file($filePath)) respond(['error' => 'Evidence file is unavailable.'], 404);
    header_remove('Content-Type');
    header('Content-Type: ' . $fileRecord['mime_type']);
    header('Content-Length: ' . filesize($filePath));
    header('Content-Disposition: inline; filename="audit-evidence-' . $recordId . '"');
    header('Cache-Control: private, no-store');
    readfile($filePath);
    exit;
}

if ($resource === 'visits') {
    if ($method === 'POST' && count($segments) === 1) {
        $actor = requireUser(); requireCsrf();
        if (!in_array($actor['role'], ['housekeeper','technician'], true)) respond(['error' => 'Only field staff can start a site visit.'], 403);
        $data = body(); $siteId = (int)($data['site_id'] ?? 0);
        $lat = $data['latitude'] ?? null; $lng = $data['longitude'] ?? null;
        if ($siteId < 1 || !is_numeric($lat) || !is_numeric($lng) || abs((float)$lat) > 90 || abs((float)$lng) > 180) respond(['error' => 'A valid site and current GPS location are required to check in.'], 422);
        $clientVisitId=cleanText($data['client_visit_id']??null,'Client visit ID',100);
        if($clientVisitId){$existing=$pdo->prepare('SELECT id,visit_code,auditor_id,visit_status FROM visits WHERE client_visit_id=? LIMIT 1');$existing->execute([$clientVisitId]);$prior=$existing->fetch();if($prior){if((int)$prior['auditor_id']!==(int)$actor['id'])respond(['error'=>'This offline visit ID is already in use.'],409);respond(['id'=>(int)$prior['id'],'visit_code'=>$prior['visit_code'],'visit_status'=>$prior['visit_status']]);}}
        $assigned = $pdo->prepare("SELECT s.id FROM sites s JOIN site_assignments a ON a.site_id=s.id WHERE s.id=? AND s.activity_status='active' AND a.user_id=? AND a.activity_status='active' AND a.starts_on<=CURDATE() AND (a.ends_on IS NULL OR a.ends_on>=CURDATE()) LIMIT 1");
        $assigned->execute([$siteId, $actor['id']]);
        if (!$assigned->fetchColumn()) respond(['error' => 'This site is not currently assigned to your account.'], 403);
        $templateId = (int)$pdo->query("SELECT id FROM checklist_templates WHERE activity_status='active' ORDER BY version DESC LIMIT 1")->fetchColumn();
        if (!$templateId) respond(['error' => 'No active audit checklist has been configured.'], 409);
        $code = 'VST-' . gmdate('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $checkInAt = date('Y-m-d H:i:s');
        if (!empty($data['check_in_at'])) {
            try { $clientTime = new DateTimeImmutable((string)$data['check_in_at']); $now = new DateTimeImmutable(); if ($clientTime <= $now->modify('+10 minutes') && $clientTime >= $now->modify('-14 days')) $checkInAt = $clientTime->format('Y-m-d H:i:s'); }
            catch (Throwable) { /* Use server receipt time if the device timestamp is invalid. */ }
        }
        $stmt = $pdo->prepare('INSERT INTO visits (visit_code,client_visit_id,site_id,auditor_id,checklist_template_id,visit_status,check_in_at,check_in_lat,check_in_lng) VALUES (?,?,?,?,?,?,?,?,?)');
        $stmt->execute([$code, $clientVisitId, $siteId, $actor['id'], $templateId, 'in_progress', $checkInAt, (float)$lat, (float)$lng]);
        $id = (int)$pdo->lastInsertId(); audit($pdo, (int)$actor['id'], 'check_in', 'visit', $id, ['visit_code'=>$code]);
        respond(['id'=>$id,'visit_code'=>$code,'visit_status'=>'in_progress','check_in_at'=>date(DATE_ATOM),'check_in_lat'=>(float)$lat,'check_in_lng'=>(float)$lng], 201);
    }
    if ($method === 'POST' && $recordId && ($segments[2] ?? '') === 'progress') {
        $actor = requireUser(); requireCsrf();
        $stmt = $pdo->prepare("SELECT id,auditor_id,checklist_template_id,visit_status FROM visits WHERE id=? LIMIT 1");
        $stmt->execute([$recordId]);
        $visit = $stmt->fetch();
        if (!$visit) respond(['error'=>'Visit not found.'], 404);
        if ((int)$visit['auditor_id'] !== (int)$actor['id'] || !in_array($actor['role'], ['housekeeper','technician'], true)) respond(['error'=>'You do not have access to update this visit.'], 403);
        if ($visit['visit_status'] === 'submitted') respond(['ok'=>true,'visit_status'=>'submitted']);
        if ($visit['visit_status'] !== 'in_progress') respond(['error'=>'This visit is no longer in progress.'], 409);
        $data = body();
        $answers = $data['answers'] ?? [];
        if (!is_array($answers)) respond(['error'=>'Answers must be a list.'], 422);
        $questionCheck = $pdo->prepare("SELECT id FROM checklist_questions WHERE id=? AND template_id=? AND activity_status='active'");
        $upsert = $pdo->prepare('INSERT INTO visit_answers (visit_id,question_id,answer_value,result,notes) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE answer_value=VALUES(answer_value),result=VALUES(result),notes=VALUES(notes),updated_at=CURRENT_TIMESTAMP');
        $pdo->beginTransaction();
        try {
            $savedCount = 0;
            foreach ($answers as $answer) {
                if (!is_array($answer)) continue;
                $questionId = (int)($answer['question_id'] ?? 0);
                $result = $answer['result'] ?? null;
                if ($questionId < 1 || !in_array($result, ['pass','fail','not_applicable'], true)) continue;
                $questionCheck->execute([$questionId, $visit['checklist_template_id']]);
                if (!$questionCheck->fetchColumn()) continue;
                $upsert->execute([$recordId, $questionId, cleanText($answer['value'] ?? null, 'Answer', 1000), $result, cleanText($answer['notes'] ?? null, 'Answer notes', 2000)]);
                $savedCount++;
            }
            $incident = !empty($data['incident_reported']) ? 1 : 0;
            $notes = cleanText($data['incident_notes'] ?? null, 'Incident notes', 5000);
            $pdo->prepare('UPDATE visits SET incident_reported=?,incident_notes=? WHERE id=?')->execute([$incident, $notes, $recordId]);
            $pdo->commit();
            respond(['ok'=>true, 'saved_count'=>$savedCount]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }
    if ($method === 'POST' && $recordId && ($segments[2] ?? '') === 'submit') {
        $actor = requireUser(); requireCsrf();
        $stmt = $pdo->prepare("SELECT id,auditor_id,checklist_template_id,visit_status FROM visits WHERE id=? LIMIT 1"); $stmt->execute([$recordId]); $visit=$stmt->fetch();
        if (!$visit) respond(['error'=>'Visit not found.'],404);
        if ((int)$visit['auditor_id'] !== (int)$actor['id'] || !in_array($actor['role'], ['housekeeper','technician'], true)) respond(['error'=>'You do not have access to submit this visit.'],403);
        if (!in_array($visit['visit_status'], ['in_progress','submitted'], true)) respond(['error'=>'This visit is no longer available for submission.'],409);
        $data = body(); $answers = $data['answers'] ?? []; $lat=$data['latitude']??null; $lng=$data['longitude']??null;
        if (!is_array($answers) || !is_numeric($lat) || !is_numeric($lng) || abs((float)$lat)>90 || abs((float)$lng)>180) respond(['error'=>'Checklist answers and GPS check-out are required.'],422);
        $checkOutAt=date('Y-m-d H:i:s');if(!empty($data['check_out_at'])){try{$clientTime=new DateTimeImmutable((string)$data['check_out_at']);$now=new DateTimeImmutable();if($clientTime<=$now->modify('+10 minutes')&&$clientTime>=$now->modify('-14 days'))$checkOutAt=$clientTime->format('Y-m-d H:i:s');}catch(Throwable){/* Use server receipt time when the device timestamp is invalid. */}}
        $questionCheck=$pdo->prepare("SELECT id FROM checklist_questions WHERE id=? AND template_id=? AND activity_status='active'");
        $upsert=$pdo->prepare('INSERT INTO visit_answers (visit_id,question_id,answer_value,result,notes) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE answer_value=VALUES(answer_value),result=VALUES(result),notes=VALUES(notes),updated_at=CURRENT_TIMESTAMP');
        $pdo->beginTransaction();
        try {
            foreach($answers as $answer) {
                if(!is_array($answer)) continue;
                $questionId=(int)($answer['question_id']??0);$result=$answer['result']??null;
                if($questionId<1||!in_array($result,['pass','fail','not_applicable'],true)) continue;
                $questionCheck->execute([$questionId,$visit['checklist_template_id']]);if(!$questionCheck->fetchColumn())continue;
                $upsert->execute([$recordId,$questionId,cleanText($answer['value']??null,'Answer',1000),$result,cleanText($answer['notes']??null,'Answer notes',2000)]);
            }
            $incident=!empty($data['incident_reported'])?1:0;$notes=cleanText($data['incident_notes']??null,'Incident notes',5000);
            if($incident&&(!$notes||mb_strlen($notes)<5)) { $pdo->rollBack(); respond(['error'=>'Add an incident note before submitting the visit.'],422); }
            $pdo->prepare("UPDATE visits SET check_out_at=?,check_out_lat=?,check_out_lng=?,incident_reported=?,incident_notes=? WHERE id=?")->execute([$checkOutAt,(float)$lat,(float)$lng,$incident,$notes,$recordId]);
            $pdo->commit(); audit($pdo,(int)$actor['id'],'answers_saved','visit',$recordId,['answer_count'=>count($answers),'incident_reported'=>(bool)$incident]);
            respond(['ok'=>true,'answers_saved'=>true,'awaiting_evidence'=>true]);
        } catch (Throwable $e) { if($pdo->inTransaction())$pdo->rollBack(); throw $e; }
    }
    if ($method === 'POST' && $recordId && ($segments[2] ?? '') === 'finalize') {
        $actor=requireUser();requireCsrf();
        $stmt=$pdo->prepare('SELECT auditor_id,checklist_template_id,visit_status,incident_reported FROM visits WHERE id=?');$stmt->execute([$recordId]);$visit=$stmt->fetch();
        if(!$visit)respond(['error'=>'Visit not found.'],404);
        if((int)$visit['auditor_id']!==(int)$actor['id']||!in_array($actor['role'],['housekeeper','technician'],true))respond(['error'=>'You do not have access to finalize this visit.'],403);
        if($visit['visit_status']==='submitted')respond(['ok'=>true,'visit_status'=>'submitted']);
        if($visit['visit_status']!=='in_progress')respond(['error'=>'This visit cannot be finalized now.'],409);
        $required=$pdo->prepare("SELECT q.id,q.question_text,q.photo_required,q.sort_order,a.id answer_id,a.result,COUNT(e.id) evidence_count FROM checklist_questions q LEFT JOIN visit_answers a ON a.question_id=q.id AND a.visit_id=? LEFT JOIN visit_evidence e ON e.visit_answer_id=a.id WHERE q.template_id=? AND q.activity_status='active' GROUP BY q.id,q.question_text,q.photo_required,q.sort_order,a.id,a.result ORDER BY q.sort_order");
        $required->execute([$recordId,$visit['checklist_template_id']]);$questions=$required->fetchAll();$missing=[];
        foreach($questions as $question){$needsPhoto=(bool)$question['photo_required']||((bool)$visit['incident_reported']&&stripos($question['question_text'],'incident')!==false);if(!$question['result']||($needsPhoto&&(int)$question['evidence_count']<1))$missing[]=$question['question_text'];}
        if($missing)respond(['error'=>'Finish every checklist answer and required photo before submitting.','items'=>$missing],422);
        $pdo->prepare("UPDATE visits SET visit_status='submitted',submitted_at=NOW() WHERE id=? AND visit_status='in_progress'")->execute([$recordId]);
        audit($pdo,(int)$actor['id'],'finalized','visit',$recordId);respond(['ok'=>true,'visit_status'=>'submitted','submitted_at'=>date(DATE_ATOM)]);
    }
    if ($method === 'POST' && $recordId && ($segments[2] ?? '') === 'evidence') {
        $actor = requireUser(); requireCsrf();
        $stmt=$pdo->prepare('SELECT v.auditor_id,v.visit_status,s.site_id AS site_label FROM visits v JOIN sites s ON s.id=v.site_id WHERE v.id=?');$stmt->execute([$recordId]);$visit=$stmt->fetch();
        if(!$visit)respond(['error'=>'Visit not found.'],404);
        if((int)$visit['auditor_id']!==(int)$actor['id']||!in_array($actor['role'],['housekeeper','technician'],true))respond(['error'=>'You do not have access to attach evidence to this visit.'],403);
        $uploadId=cleanText($_POST['upload_id']??null,'Upload ID',120,true);
        $priorUpload=$pdo->prepare('SELECT id,file_path FROM visit_evidence WHERE client_upload_id=? AND visit_id=? LIMIT 1');$priorUpload->execute([$uploadId,$recordId]);
        if($previous=$priorUpload->fetch())respond(['id'=>(int)$previous['id'],'file_path'=>$previous['file_path'],'duplicate'=>true]);
        if($visit['visit_status']!=='in_progress')respond(['error'=>'Evidence cannot be added to this visit now.'],409);
        $upload=$_FILES['file']??null;if(!$upload||$upload['error']!==UPLOAD_ERR_OK)respond(['error'=>'Choose a photo to upload.'],422);
        if($upload['size']>10*1024*1024)respond(['error'=>'Photo must be 10 MB or smaller.'],413);
        $finfo=new finfo(FILEINFO_MIME_TYPE);$mime=$finfo->file($upload['tmp_name']);$extensions=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp'];
        if(!isset($extensions[$mime]))respond(['error'=>'Upload a JPEG, PNG or WebP image.'],415);
        $questionId=isset($_POST['question_id'])?(int)$_POST['question_id']:null;$answerId=null;
        if($questionId){$answerStmt=$pdo->prepare('SELECT id FROM visit_answers WHERE visit_id=? AND question_id=?');$answerStmt->execute([$recordId,$questionId]);$answerId=$answerStmt->fetchColumn()?:null;}
        $directory=__DIR__.'/storage/evidence';if(!is_dir($directory)&&!mkdir($directory,0700,true)&&!is_dir($directory))respond(['error'=>'Evidence storage is unavailable.'],503);
        $filename=bin2hex(random_bytes(24)).'.'.$extensions[$mime];$destination=$directory.'/'.$filename;
        if(!move_uploaded_file($upload['tmp_name'],$destination))respond(['error'=>'Could not save the uploaded photo.'],500);
        $capturedAt=null;if(!empty($_POST['captured_at'])){try{$capturedAt=(new DateTimeImmutable((string)$_POST['captured_at']))->format('Y-m-d H:i:s');}catch(Throwable){$capturedAt=null;}}
        if (($_POST['watermarked'] ?? '0') !== '1' && extension_loaded('gd')) {
            $wmSite = cleanText($_POST['watermark_site_id'] ?? $visit['site_label'], 'Watermark ATM ID', 80) ?: (string)$visit['site_label'];
            $wmTime = cleanText($_POST['watermark_time'] ?? ($capturedAt ?? date('Y-m-d H:i:s')), 'Watermark Timestamp', 32) ?: date('Y-m-d H:i:s');
            $im = match ($mime) {
                'image/jpeg' => @imagecreatefromjpeg($destination),
                'image/png' => @imagecreatefrompng($destination),
                'image/webp' => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($destination) : false,
                default => false,
            };
            if ($im) {
                if ($mime === 'image/jpeg' && function_exists('exif_read_data')) {
                    $exif = @exif_read_data($destination);
                    $ori = (int)($exif['Orientation'] ?? 1);
                    if ($ori === 3) $im = imagerotate($im, 180, 0) ?: $im;
                    elseif ($ori === 6) $im = imagerotate($im, -90, 0) ?: $im;
                    elseif ($ori === 8) $im = imagerotate($im, 90, 0) ?: $im;
                }
                imagealphablending($im, true);
                imagesavealpha($im, true);
                $w = imagesx($im);
                $h = imagesy($im);
                $fontPath = null;
                foreach (['C:/Windows/Fonts/arialbd.ttf', 'C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'] as $cand) {
                    if (is_file($cand)) { $fontPath = $cand; break; }
                }
                $line1 = 'DATETIME :' . $wmTime;
                $line2 = 'ATM ID: ' . $wmSite;
                $green = imagecolorallocate($im, 0, 255, 0);
                $shadow = imagecolorallocatealpha($im, 0, 0, 0, 40);
                $margin = max(14, intdiv($w, 45));
                if ($fontPath && function_exists('imagettftext')) {
                    $fontSize = max(18, min(42, intdiv($w, 26)));
                    $lh = (int)round($fontSize * 1.38);
                    $x = $margin;
                    $y1 = $margin + $fontSize;
                    $y2 = $y1 + $lh;
                    imagettftext($im, $fontSize, 0, $x + 2, $y1 + 2, $shadow, $fontPath, $line1);
                    imagettftext($im, $fontSize, 0, $x, $y1, $green, $fontPath, $line1);
                    imagettftext($im, $fontSize, 0, $x + 2, $y2 + 2, $shadow, $fontPath, $line2);
                    imagettftext($im, $fontSize, 0, $x, $y2, $green, $fontPath, $line2);
                } else {
                    $fh = imagefontheight(5);
                    $x = $margin;
                    $y1 = $margin;
                    $y2 = $y1 + $fh + 6;
                    imagestring($im, 5, $x + 1, $y1 + 1, $line1, $shadow);
                    imagestring($im, 5, $x, $y1, $line1, $green);
                    imagestring($im, 5, $x + 1, $y2 + 1, $line2, $shadow);
                    imagestring($im, 5, $x, $y2, $line2, $green);
                }
                match ($mime) {
                    'image/jpeg' => @imagejpeg($im, $destination, 86),
                    'image/png' => @imagepng($im, $destination),
                    'image/webp' => function_exists('imagewebp') ? @imagewebp($im, $destination, 86) : null,
                    default => null,
                };
                imagedestroy($im);
            }
        }
        $savedSize = is_file($destination) ? (int)filesize($destination) : (int)$upload['size'];
        $photoLat=isset($_POST['latitude'])&&is_numeric($_POST['latitude'])?(float)$_POST['latitude']:null;$photoLng=isset($_POST['longitude'])&&is_numeric($_POST['longitude'])?(float)$_POST['longitude']:null;
        $relative='storage/evidence/'.$filename;
        if($answerId){
            $oldStmt=$pdo->prepare('SELECT id,file_path FROM visit_evidence WHERE visit_id=? AND visit_answer_id=? AND (client_upload_id IS NULL OR client_upload_id<>?)');
            $oldStmt->execute([$recordId,$answerId,$uploadId]);
            $oldRows=$oldStmt->fetchAll();
            foreach($oldRows as $old){
                $oldPath=realpath(__DIR__.'/'.$old['file_path']);
                $root=realpath($directory);
                if($oldPath&&$root&&str_starts_with($oldPath,$root.DIRECTORY_SEPARATOR)&&is_file($oldPath))@unlink($oldPath);
                $pdo->prepare('DELETE FROM visit_evidence WHERE id=?')->execute([$old['id']]);
            }
        }
        $stmt=$pdo->prepare('INSERT INTO visit_evidence (client_upload_id,visit_answer_id,visit_id,file_path,original_name,mime_type,file_size,captured_at,latitude,longitude) VALUES (?,?,?,?,?,?,?,?,?,?)');
        $stmt->execute([$uploadId,$answerId,$recordId,$relative,cleanText($upload['name']??null,'File name',255),$mime,$savedSize,$capturedAt,$photoLat,$photoLng]);
        respond(['id'=>(int)$pdo->lastInsertId(),'question_id'=>$questionId,'file_path'=>$relative],201);
    }
    if($method==='GET'){$actor=requireUser();if($recordId){$stmt=$pdo->prepare('SELECT v.*,s.site_id,s.site_code,s.city,s.state,s.address,b.name bank,c.name customer,u.full_name auditor_name,rv.full_name reviewer_name FROM visits v JOIN sites s ON s.id=v.site_id JOIN banks b ON b.id=s.bank_id JOIN customers c ON c.id=s.customer_id JOIN users u ON u.id=v.auditor_id LEFT JOIN users rv ON rv.id=v.reviewed_by WHERE v.id=?');$stmt->execute([$recordId]);$visit=$stmt->fetch();if(!$visit)respond(['error'=>'Visit not found.'],404);if(in_array($actor['role'],['housekeeper','technician'],true)&&(int)$visit['auditor_id']!==(int)$actor['id'])respond(['error'=>'You do not have access to this visit.'],403);$answers=$pdo->prepare('SELECT a.*,q.category,q.question_text,q.photo_required FROM visit_answers a JOIN checklist_questions q ON q.id=a.question_id WHERE a.visit_id=? ORDER BY q.sort_order');$answers->execute([$recordId]);$visit['answers']=$answers->fetchAll();$evidence=$pdo->prepare('SELECT id,visit_answer_id,original_name,mime_type,file_size,captured_at,latitude,longitude FROM visit_evidence WHERE visit_id=? ORDER BY created_at');$evidence->execute([$recordId]);$visit['evidence']=$evidence->fetchAll();respond($visit);}$sql="SELECT v.id,v.visit_code,v.visit_status,v.check_in_at,v.submitted_at,v.incident_reported,s.site_id,s.city,s.state,b.name bank,u.full_name auditor_name,r.name auditor_role,(SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id=v.id AND va.result='pass') passed,(SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id=v.id AND va.result='fail') failed,(SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id=v.id AND va.result IS NOT NULL) answered,(SELECT COUNT(*) FROM checklist_questions cq WHERE cq.template_id=v.checklist_template_id AND cq.activity_status='active') total_questions FROM visits v JOIN sites s ON s.id=v.site_id JOIN banks b ON b.id=s.bank_id JOIN users u ON u.id=v.auditor_id JOIN roles r ON r.id=u.role_id WHERE 1=1";$params=[];if(in_array($actor['role'],['housekeeper','technician'],true)){$sql.=' AND v.auditor_id=?';$params[]=$actor['id'];}if(isset($_GET['status'])){$sql.=' AND v.visit_status=?';$params[]=(string)$_GET['status'];}if(isset($_GET['from'])){$sql.=' AND v.check_in_at>=?';$params[]=(string)$_GET['from'];}if(isset($_GET['to'])){$sql.=' AND v.check_in_at<?';$params[]=(string)$_GET['to'];}$sql.=' ORDER BY v.check_in_at DESC LIMIT 250';$stmt=$pdo->prepare($sql);$stmt->execute($params);respond($stmt->fetchAll());}
    if($method==='PATCH'&&$recordId){$actor=requireManager();requireCsrf();$d=body();$status=$d['visit_status']??'';if(!in_array($status,['approved','escalated'],true))respond(['error'=>'A visit can be approved or escalated.'],422);$stmt=$pdo->prepare("UPDATE visits SET visit_status=?,reviewed_by=?,reviewed_at=NOW(),review_notes=? WHERE id=? AND visit_status IN ('submitted','escalated')");$stmt->execute([$status,$actor['id'],cleanText($d['review_notes']??null,'Review notes',2000),$recordId]);if(!$stmt->rowCount())respond(['error'=>'Visit not found or no longer awaiting review.'],409);audit($pdo,(int)$actor['id'],$status,'visit',$recordId);respond(['ok'=>true,'visit_status'=>$status]);}
}

if ($resource === 'reports' && $method === 'GET') {
    requireManager();$from=$_GET['from']??date('Y-m-01');$to=$_GET['to']??date('Y-m-d',strtotime('+1 day'));$stmt=$pdo->prepare("SELECT v.id visit_id,s.site_id,s.site_code,s.city,s.state,b.name bank,c.name customer,u.full_name auditor_name,v.visit_code,v.visit_status,v.check_in_at,v.check_out_at,v.incident_reported,v.incident_notes,COUNT(a.id) total_questions,SUM(a.result='pass') passed,SUM(a.result='fail') failed FROM visits v JOIN sites s ON s.id=v.site_id JOIN banks b ON b.id=s.bank_id JOIN customers c ON c.id=s.customer_id JOIN users u ON u.id=v.auditor_id LEFT JOIN visit_answers a ON a.visit_id=v.id WHERE v.check_in_at>=? AND v.check_in_at<? GROUP BY v.id ORDER BY v.check_in_at DESC LIMIT 1000");$stmt->execute([$from,$to]);respond($stmt->fetchAll());
}

if ($resource === 'calendar' && $method === 'GET') {
    $actor = requireUser();
    $month = isset($_GET['month']) && preg_match('/^\d{4}-\d{2}$/', (string)$_GET['month']) ? (string)$_GET['month'] : date('Y-m');
    $monthStart = $month . '-01';
    $monthTs = strtotime($monthStart);
    if ($monthTs === false) respond(['error' => 'Invalid month format. Use YYYY-MM.'], 422);
    $daysInMonth = (int)date('t', $monthTs);
    $monthEnd = date('Y-m-d', strtotime($monthStart . ' +1 month'));
    $monthLastDay = $month . '-' . str_pad((string)$daysInMonth, 2, '0', STR_PAD_LEFT);

    $isField = in_array($actor['role'], ['housekeeper', 'technician'], true);
    $siteFilter = isset($_GET['site_id']) && ctype_digit((string)$_GET['site_id']) ? (int)$_GET['site_id'] : null;
    $userFilter = $isField ? (int)$actor['id'] : (isset($_GET['user_id']) && ctype_digit((string)$_GET['user_id']) ? (int)$_GET['user_id'] : null);

    $siteSql = "SELECT s.id, s.site_id, s.site_code, s.city, s.state, b.name bank, c.name customer,
        a.starts_on, a.ends_on, a.user_id assigned_user_id, u.full_name assigned_staff_name
        FROM sites s
        JOIN banks b ON b.id = s.bank_id
        JOIN customers c ON c.id = s.customer_id
        LEFT JOIN site_assignments a ON a.site_id = s.id AND a.activity_status = 'active' AND a.starts_on <= ? AND (a.ends_on IS NULL OR a.ends_on >= ?)
        LEFT JOIN users u ON u.id = a.user_id
        WHERE s.activity_status = 'active'";
    $siteParams = [$monthLastDay, $monthStart];
    if ($isField) {
        $siteSql .= " AND a.user_id = ?";
        $siteParams[] = $actor['id'];
    } elseif ($userFilter) {
        $siteSql .= " AND a.user_id = ?";
        $siteParams[] = $userFilter;
    }
    if ($siteFilter) {
        $siteSql .= " AND s.id = ?";
        $siteParams[] = $siteFilter;
    }
    $siteSql .= " ORDER BY s.site_id ASC";
    $siteStmt = $pdo->prepare($siteSql);
    $siteStmt->execute($siteParams);
    $calendarSites = $siteStmt->fetchAll();

    $visitSql = "SELECT v.id, v.visit_code, v.site_id site_db_id, s.site_id, s.city, b.name bank,
        DATE(v.check_in_at) visit_date, v.visit_status, v.check_in_at, v.submitted_at, v.incident_reported,
        v.auditor_id, u.full_name auditor_name,
        (SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id = v.id AND va.result = 'pass') passed,
        (SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id = v.id AND va.result = 'fail') failed,
        (SELECT COUNT(*) FROM visit_answers va WHERE va.visit_id = v.id AND va.result IS NOT NULL) answered,
        (SELECT COUNT(*) FROM checklist_questions cq WHERE cq.template_id = v.checklist_template_id AND cq.activity_status = 'active') total_questions
        FROM visits v
        JOIN sites s ON s.id = v.site_id
        JOIN banks b ON b.id = s.bank_id
        JOIN users u ON u.id = v.auditor_id
        WHERE v.check_in_at >= ? AND v.check_in_at < ?";
    $visitParams = [$monthStart . ' 00:00:00', $monthEnd . ' 00:00:00'];
    if ($isField) {
        $visitSql .= " AND v.auditor_id = ?";
        $visitParams[] = $actor['id'];
    } elseif ($userFilter) {
        $visitSql .= " AND v.auditor_id = ?";
        $visitParams[] = $userFilter;
    }
    if ($siteFilter) {
        $visitSql .= " AND v.site_id = ?";
        $visitParams[] = $siteFilter;
    }
    $visitSql .= " ORDER BY v.check_in_at DESC";
    $visitStmt = $pdo->prepare($visitSql);
    $visitStmt->execute($visitParams);
    $calendarVisits = $visitStmt->fetchAll();

    respond([
        'month' => $month,
        'today' => date('Y-m-d'),
        'days_in_month' => $daysInMonth,
        'sites' => $calendarSites,
        'visits' => $calendarVisits,
    ]);
}

respond(['error' => 'Endpoint not found.'], 404);
