# Agrega archivos al target AudioStickers del proyecto de Xcode (idempotente).
# Uso: scripts/xcode-add-files.sh <grupo relativo a ios/AudioStickers> <archivo>...
require 'xcodeproj'

group_path, *files = ARGV
abort 'uso: xcode-add-files.rb <grupo> <archivos...>' if group_path.nil? || files.empty?

root = File.expand_path('../ios', __dir__)
project = Xcodeproj::Project.open(File.join(root, 'AudioStickers.xcodeproj'))
target = project.targets.find { |t| t.name == 'AudioStickers' } or abort 'sin target AudioStickers'

# El grupo AudioStickers de la plantilla no tiene path: sus hijos van relativos a ios/.
group = project.main_group['AudioStickers']
group_path.split('/').each_with_index do |name, index|
  path = index.zero? && group.path.nil? ? "AudioStickers/#{name}" : name
  existing = group[name]
  existing.path = path if existing && existing.path != path
  group = existing || group.new_group(name, path)
end

files.each do |name|
  next if group.files.any? { |f| f.path == name }
  ref = group.new_reference(name)
  target.source_build_phase.add_file_reference(ref) if name.end_with?('.m', '.mm', '.swift', '.c', '.cpp')
  puts "agregado #{group_path}/#{name}"
end
project.save
